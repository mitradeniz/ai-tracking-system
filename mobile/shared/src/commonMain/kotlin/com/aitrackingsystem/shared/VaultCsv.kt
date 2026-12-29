package com.aitrackingsystem.shared

// What other password managers write when the person takes their passwords out of them: a table (CSV) with everything in clear.
// It is read in memory only; neither this file nor whoever calls it writes any of it anywhere (docs/cloud/vault.md).

/** Why nothing could be read from a file. */
enum class CsvProblem {
    /** Larger than any such file is. */
    TooLarge,

    /** No text, or no table that can be read without guessing: a password read wrong would be worse than none. */
    Broken,

    /** Its first line does not name a column with passwords. */
    NoColumns,

    /** The columns are there, and nothing in them. */
    Empty,
}

/** One line of the table. "badCode": it had something for one-time codes that this app cannot make codes from. */
data class CsvLine(
    val title: String, val account: String = "", val sites: List<String> = emptyList(), val apps: List<String> = emptyList(), val tags: List<String> = emptyList(),
    val password: String = "", val code: Totp? = null, val note: String = "", val badCode: Boolean = false,
) {
    fun draft() = VaultDraft(
        null, null, title, account, sites, tags,
        buildMap {
            if (password.isNotEmpty()) put(SecretKind.Password, VaultSecret(password))
            code?.let { put(SecretKind.Code, VaultSecret(it.secret, it.digits, it.period)) }
            if (note.isNotEmpty()) put(SecretKind.Note, VaultSecret(note))
        },
        apps,
    )

    override fun toString() = "CsvLine"
}

/** What the vault has already, to be asked for each line of a file. */
class VaultHeld(items: List<VaultEntry>) {
    private val all = items.flatMap { e -> e.sides.flatMap { s -> keys(s.text.account, s.text.title, s.text.sites, s.text.apps) } }.toHashSet()

    /** Whether there is one for the same account at the same place. Its password is not looked at: that would take the person's finger. */
    operator fun contains(line: CsvLine) = keys(line.account, line.title, line.sites, line.apps).any { it in all }

    private fun keys(account: String, title: String, sites: List<String>, apps: List<String>): List<List<String>> {
        val who = searchable(account.trim())
        return (sites.map { hostIn(it) ?: it } + apps).map { listOf(who, it) }.ifEmpty { listOf(listOf(who, "", searchable(title.trim()))) }
    }
}

/**
 * What was read. "left": lines without any secret, or with another number of columns than the first line has. "lost": columns that this app does
 * not take in and that have something in them, by the names they have there.
 */
class CsvFile(val lines: List<CsvLine>, val left: Int, val problem: CsvProblem? = null, val lost: List<String> = emptyList()) {
    /** Without those that are in the vault now. */
    fun without(done: Collection<CsvLine>) = done.toHashSet().let { d -> CsvFile(lines.filter { it !in d }, left, problem, lost) }
}

/** Longer ones are not read, nor ones with more lines, which are several vaults full. */
const val CSV_BYTES = 8 shl 20
const val CSV_LINES = 5_000
private const val COLUMNS = 200

/** Longer than any address, and than any list of them that somebody typed. */
private const val PLACES = 8_192

/** What each column is called by the apps that write one: Google, Firefox, Apple, Bitwarden, 1Password, LastPass, KeePassXC, Dashlane, NordPass, Proton Pass. */
private val TITLE = listOf("title", "name")
private val SITE = listOf("url", "loginuri", "urls", "website")
private val ACCOUNT = listOf("username", "loginusername", "user", "login", "email")
private val PASSWORD = listOf("password", "loginpassword")
private val CODE = listOf("otpauth", "totp", "logintotp", "otpurl", "otp")
private val NOTE = listOf("note", "notes", "extra")
private val TAGS = listOf("tags", "folder", "group", "grouping", "category")

/** Theirs alone, and nothing that the person would miss. */
private val THEIRS = setOf(
    "favorite", "fav", "archived", "type", "reprompt", "vault", "icon", "httprealm", "formactionorigin", "guid", "uuid",
    "timecreated", "timelastused", "timepasswordchanged", "created", "lastmodified", "createtime", "modifytime",
)

fun readCsv(bytes: ByteArray): CsvFile {
    fun no(why: CsvProblem) = CsvFile(emptyList(), 0, why)
    if (bytes.size > CSV_BYTES) return no(CsvProblem.TooLarge)
    val text = runCatching { bytes.decodeToString(throwOnInvalidSequence = true) }.getOrNull()?.removePrefix("\uFEFF") ?: return no(CsvProblem.Broken)
    if ('\u0000' in text) return no(CsvProblem.Broken)
    // Some languages' tables are parted by another sign: the one with which the first line has a column of passwords.
    val sign = listOf(',', ';', '\t').find { s -> table(text.lineSequence().first(), s)?.singleOrNull()?.any { columnOf(it) in PASSWORD } == true } ?: return no(CsvProblem.NoColumns)
    val rows = table(text, sign) ?: return no(CsvProblem.Broken)
    if (rows.size > CSV_LINES + 1) return no(CsvProblem.TooLarge)
    val head = rows.first().map(::columnOf)
    // Two columns of the same name: which of them counts would be a guess.
    if (PASSWORD.sumOf { p -> head.count { it == p } } != 1) return no(CsvProblem.NoColumns)
    val filled = rows.drop(1)
    if (filled.isEmpty()) return no(CsvProblem.Empty)
    val used = mutableSetOf<Int>()
    val lost = mutableSetOf<Int>()
    val lines = filled.map { r ->
        if (r.size != head.size) return@map null
        used.clear()
        lineOf(head, r, used).also { l -> if (l != null) r.indices.filterTo(lost) { it !in used && head[it] !in THEIRS && r[it].isNotBlank() && r[it].trim() != NO_SITE } }
    }
    return CsvFile(lines.filterNotNull().distinct(), lines.count { it == null }, lost = lost.sorted().map { rows.first()[it].trim() })
}

/** "login_uri", "Login URI" and "loginUri" are one. */
private fun columnOf(name: String) = name.lowercase().filter { it.isLetterOrDigit() }

/** "used": gets the columns that are taken in. Null: there is no secret in it, or it is more than such a line can be. */
private fun lineOf(head: List<String>, row: List<String>, used: MutableSet<Int>): CsvLine? {
    /** The first of these columns that says something. */
    fun of(names: List<String>) = names.firstNotNullOfOrNull { n -> head.indexOf(n).takeIf { it >= 0 && row[it].isNotBlank() } }?.let { used += it; row[it] }.orEmpty()
    val places = several(of(SITE).also { if (it.length > PLACES) return null }).filter { it != NO_SITE }
    val apps = places.mapNotNull(::appIn).distinct()
    val sites = places.filter { appIn(it) == null }.map { if ("://" in it) it else "https://$it" }.distinct()
    // As it stands there, blanks too: they may belong to it.
    val password = of(PASSWORD)
    val code = of(CODE)
    val note = of(NOTE).trim()
    if (password.isEmpty() && code.isEmpty() && note.isEmpty()) return null
    val account = of(ACCOUNT).trim()
    val title = of(TITLE).trim().ifEmpty { sites.firstNotNullOfOrNull(::hostIn) ?: apps.firstOrNull()?.let(::packageIn) ?: account.ifEmpty { "?" } }
    val totp = if (code.isEmpty()) null else Totp.read(code)
    return CsvLine(title, account, sites, apps, of(TAGS).split(',', ';').map { it.trim() }.filter { it.isNotEmpty() }, password, totp, note, badCode = code.isNotEmpty() && totp == null)
}

/** Several addresses in one column: a comma or a blank counts only where another address begins, as an address may have one in it. */
private fun several(all: String): List<String> {
    val found = mutableListOf<String>()
    var from = 0
    var at = all.indexOf("://")
    while (at >= 0) {
        var start = at
        while (start > from && all[start - 1].let { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it in "+.-" }) start--
        var end = start
        while (end > from && all[end - 1].isWhitespace()) end--
        val comma = end > from && all[end - 1] == ','
        if (start < at && all[start].let { it in 'a'..'z' || it in 'A'..'Z' } && (comma || end < start)) {
            found += all.substring(from, if (comma) end - 1 else end)
            from = start
        }
        at = all.indexOf("://", at + 3)
    }
    found += all.substring(from)
    return found.map { it.trim() }.filter { it.isNotEmpty() }
}

/** How LastPass says that it is a note. */
private const val NO_SITE = "http://sn"

/** The rows of a table (RFC 4180) but for the empty ones, and no more than are read. Null: a quotation mark stands where none can or is not closed, or there are too many columns. */
private fun table(text: String, sign: Char): List<List<String>>? {
    val rows = mutableListOf<List<String>>()
    var row = mutableListOf<String>()
    val cell = StringBuilder()
    var i = 0
    fun ends(at: Int) = at >= text.length || text[at] == sign || text[at] == '\n' || text[at] == '\r'
    while (i <= text.length) {
        cell.clear()
        if (i < text.length && text[i] == '"') {
            i++
            while (true) {
                val end = text.indexOf('"', i)
                if (end < 0) return null
                cell.append(text, i, end)
                i = end + 1
                if (i >= text.length || text[i] != '"') break
                cell.append('"')
                i++
            }
            if (!ends(i)) return null
        } else {
            val from = i
            while (!ends(i)) i++
            cell.append(text, from, i)
        }
        row += cell.toString()
        if (row.size > COLUMNS) return null
        if (i < text.length && text[i] == sign) {
            i++
            continue
        }
        if (rows.isEmpty() || row.any { it.isNotBlank() }) rows += row
        if (rows.size > CSV_LINES + 1) return rows
        row = mutableListOf()
        // A line ends with one sign or two, and the last one may have none.
        i += if (text.startsWith("\r\n", i)) 2 else 1
        if (i == text.length) break
    }
    return rows
}
