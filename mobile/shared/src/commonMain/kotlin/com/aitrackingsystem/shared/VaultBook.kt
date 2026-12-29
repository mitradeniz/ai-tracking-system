package com.aitrackingsystem.shared

/** A body that a change brought: whose, when, and what it took the place of. */
class VaultVersion(val ver: String, val item: String, val by: String, val at: Long, val over: List<String>, val same: Boolean, val change: String)

/** One entry of an item's history. "gone": it was deleted with this. */
data class VaultPast(val by: String, val at: Long, val gone: Boolean)

/**
 * What a phone knows of one vault: the chain of rosters, the changes in the order they came, and which bodies count after them.
 * It takes only what VaultReader finds right, and the outcome does not depend on the order in which two phones' changes come
 * (docs/cloud/vault.md, "Two phones write"). It opens nothing and keeps nothing on the disk.
 */
class VaultBook(private val reader: VaultReader) {
    val rosters = mutableListOf<VaultRoster>()
    val rosterRecords = mutableListOf<Envelope>()
    val changes = mutableListOf<VaultChange>()
    val changeRecords = mutableListOf<Envelope>()
    private val known = mutableSetOf<String>()
    private val places = mutableMapOf<String, MutableList<String>>()
    /** By the item and the body's name: what a change says of one item does nothing to another one, whatever bodies it names. */
    private val versions = mutableMapOf<Pair<String, String>, VaultVersion>()
    private val byItem = linkedMapOf<String, MutableList<VaultVersion>>()
    private val replaced = mutableSetOf<Pair<String, String>>()
    private val gone = mutableMapOf<String, MutableList<VaultPast>>()

    /** The changes that somebody's change names as known, by the phone that made them. */
    private val needed = mutableMapOf<String, VaultPlace>()

    /** Something was refused that should have counted, or two phones were told different things: the history here is not whole. */
    var broken = false

    val newest: VaultRoster get() = rosters.last()
    val empty: Boolean get() = rosters.isEmpty()

    /** The last change of a phone that was taken; null: none. */
    fun place(kid: String): VaultPlace? = places[kid]?.let { VaultPlace(it.size.toLong(), it.last()) }

    /** Whether this record is in here already. */
    fun has(record: Envelope): Boolean = reader.hash(record.payload) in known

    /** Null: it is in the chain now, or was before. */
    fun take(roster: Envelope, now: Long): VaultProblem? {
        if (has(roster)) return null
        val read = reader.roster(roster, rosters.lastOrNull(), now)
        read.value?.let {
            rosters += it
            rosterRecords += roster
            known += it.hash
        }
        return read.error
    }

    /** What would be wrong with it, without taking it; null: nothing. */
    fun wrong(record: Envelope, now: Long): VaultProblem? = reader.change(record, rosters, ::place, now).error

    /** Null: it counts now, or did before. */
    fun change(record: Envelope, now: Long): VaultProblem? {
        if (has(record)) return null
        val read = reader.change(record, rosters, ::place, now)
        val c = read.value ?: return read.error
        changes += c
        changeRecords += record
        known += c.hash
        places.getOrPut(c.by) { mutableListOf() } += c.hash
        for (s in c.body.seen) if (s.n > (needed[s.kid]?.n ?: 0)) needed[s.kid] = VaultPlace(s.n, s.hash) else if (needed[s.kid]?.let { it.n == s.n && it.hash != s.hash } == true) broken = true
        for (i in c.body.items) {
            for (o in i.over) replaced += i.item to o
            if (i.gone) {
                gone.getOrPut(i.item) { mutableListOf() } += VaultPast(c.by, c.at, true)
                continue
            }
            val v = VaultVersion(i.ver!!, i.item, c.by, c.at, i.over, i.same, c.hash)
            versions[v.item to v.ver] = v
            byItem.getOrPut(i.item) { mutableListOf() } += v
        }
        return null
    }

    /** The phones of which a change is missing that another one had seen, or that counts when a phone was taken out. */
    fun missing(): List<String> {
        val outs = if (empty) emptyList() else newest.body.gone.filter { it.last > (place(it.kid)?.n ?: 0) }.map { it.kid }
        // Also when it was another one than the one we have under that number.
        return (outs + needed.filter { (kid, p) -> places[kid]?.getOrNull(p.n.toInt() - 1) != p.hash }.keys).distinct()
    }

    fun seen(except: String): List<VaultSeen> = places.keys.filter { it != except }.map { kid -> place(kid)!!.let { VaultSeen(kid, it.n, it.hash) } }.takeLast(VaultLimits.SEEN)

    val items: Set<String> get() = byItem.keys

    /** Whether this phone has read of this version of the item, whatever became of it. */
    fun knows(item: String, ver: String): Boolean = (item to ver) in versions

    fun version(item: String, ver: String): VaultVersion? = versions[item to ver]

    /** All that no change has taken the place of yet. What replaces the item names all of these. */
    fun open(item: String): List<VaultVersion> = byItem[item].orEmpty().filter { (item to it.ver) !in replaced }

    /** The bodies that count. None: deleted. More than one: the person has to choose. */
    fun counting(item: String): List<VaultVersion> {
        val all = open(item)
        if (all.size < 2) return all
        // Closed for others only, one says the same as what it took the place of: that is what is compared.
        val said = all.groupBy { root(it) }
        val left = said.keys.filter { r -> said.keys.none { o -> o != r && r in before(item, o) } }
        return left.map { r -> said.getValue(r).minBy { it.ver } }.sortedBy { it.at }
    }

    private fun root(v: VaultVersion): String {
        var at = v
        val been = mutableSetOf(at.ver)
        while (at.same) at = versions[v.item to at.over.first()]?.takeIf { been.add(it.ver) } ?: return at.over.first()
        return at.ver
    }

    /** Everything that a version came after, as far as this phone knows. */
    private fun before(item: String, ver: String): Set<String> {
        val found = mutableSetOf<String>()
        val next = ArrayDeque(versions[item to ver]?.over.orEmpty())
        while (next.isNotEmpty()) next.removeFirst().let { if (found.add(it)) next += versions[item to it]?.over.orEmpty() }
        return found
    }

    /** What happened with an item, the newest first; that it was only closed for others is nothing the person did with it. */
    fun history(item: String): List<VaultPast> = (byItem[item].orEmpty().filter { !it.same }.map { VaultPast(it.by, it.at, false) } + gone[item].orEmpty()).sortedByDescending { it.at }

    /** Who deleted an item that is still there, because somebody had changed it without knowing. */
    fun deletedBy(item: String): String? = gone[item]?.lastOrNull()?.by?.takeIf { open(item).isNotEmpty() }

    /** When a phone was taken out: what it could open and was not changed since should be changed at its site. */
    fun goneAt(kid: String): Long? = rosters.firstOrNull { r -> r.body.gone.any { it.kid == kid } }?.at

    /** Whether it was a phone that is out now, and not a kit. */
    fun wasPhone(kid: String): Boolean = rosters.any { it.member(kid)?.role == "phone" }
}
