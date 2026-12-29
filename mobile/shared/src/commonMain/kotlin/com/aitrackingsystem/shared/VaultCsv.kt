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

    /** Whether the vault has one for the same account at the same place already. Its password is not looked at: that would take the person's finger. */
    fun isIn(items: List<VaultEntry>): Boolean {
        val here = places(sites, apps)
        return items.any { e ->
            e.sides.any { s ->
                val there = places(s.text.sites, s.text.apps)
                searchable(s.text.account.trim()) == searchable(account) && if (here.isEmpty()) there.isEmpty() && searchable(s.text.title.trim()) == searchable(title) else there.any { it in here }
            }
        }
    }

    private fun places(sites: List<String>, apps: List<String>) = (sites.map { hostIn(it) ?: it } + apps).toSet()

    override fun toString() = "CsvLine"
}

/** What was read. "left": lines without any secret, or with another number of columns than the first line has. */
class CsvFile(val lines: List<CsvLine>, val left: Int, val problem: CsvProblem? = null)

/** Longer ones are not read. */
const val CSV_BYTES = 8 shl 20

/** What each column is called by the apps that write one: Google, Firefox, Apple, Bitwarden, 1Password, LastPass, KeePassXC, Dashlane, NordPass, Proton Pass. */
private val TITLE = listOf("title", "name")
private val SITE = listOf("url", "loginuri", "urls", "website")
private val ACCOUNT = listOf("username", "loginusername", "user", "login", "email")
private val PASSWORD = listOf("password", "loginpassword")
private val CODE = listOf("otpauth", "totp", "logintotp", "otpurl", "otp")
private val NOTE = listOf("note", "notes", "extra")
private val TAGS = listOf("tags", "folder", "group", "grouping", "category")

fun readCsv(bytes: ByteArray): CsvFile {
    fun no(why: CsvProblem) = CsvFile(emptyList(), 0, why)
    if (bytes.size > CSV_BYTES) return no(CsvProblem.TooLarge)
    val text = runCatching { bytes.decodeToString(throwOnInvalidSequence = true) }.getOrNull()?.removePrefix("\uFEFF") ?: return no(CsvProblem.Broken)
    if ('\u0000' in text) return no(CsvProblem.Broken)
    // Some languages' tables are parted by another sign: the one with which the first line has a column of passwords.
    val sign = listOf(',', ';', '\t').find { s -> table(text.lineSequence().first(), s)?.singleOrNull()?.any { columnOf(it) in PASSWORD } == true } ?: return no(CsvProblem.NoColumns)
    val rows = table(text, sign) ?: return no(CsvProblem.Broken)
    val head = rows.first().map(::columnOf)
    // Two columns of the same name: which of them counts would be a guess.
    if (PASSWORD.sumOf { p -> head.count { it == p } } != 1) return no(CsvProblem.NoColumns)
    val filled = rows.drop(1).filter { r -> r.any { it.isNotBlank() } }
    if (filled.isEmpty()) return no(CsvProblem.Empty)
    val lines = filled.map { r -> if (r.size == head.size) lineOf(head, r) else null }
    return CsvFile(lines.filterNotNull().distinct(), lines.count { it == null })
}

/** "login_uri", "Login URI" and "loginUri" are one. */
private fun columnOf(name: String) = name.lowercase().filter { it.isLetterOrDigit() }

private fun lineOf(head: List<String>, row: List<String>): CsvLine? {
    /** The first of these columns that says something. */
    fun of(names: List<String>) = names.firstNotNullOfOrNull { n -> head.indexOf(n).takeIf { it >= 0 }?.let { row[it] }?.takeIf { it.isNotBlank() } }.orEmpty()
    val places = of(SITE).split(SEVERAL).map { it.trim() }.filter { it.isNotEmpty() && it != NO_SITE }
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

/** Several addresses in one column: a comma counts only where another address begins, as an address may have one in it. */
private val SEVERAL = Regex(",(?=\\s*[A-Za-z][A-Za-z0-9+.-]*://)|\\s+(?=[A-Za-z][A-Za-z0-9+.-]*://)")

/** How LastPass says that it is a note. */
private const val NO_SITE = "http://sn"

/** The rows of a table (RFC 4180). Null: a quotation mark stands where none can, or is not closed. */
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
        if (i < text.length && text[i] == sign) {
            i++
            continue
        }
        rows += row
        row = mutableListOf()
        // A line ends with one sign or two, and the last one may have none.
        i += if (text.startsWith("\r\n", i)) 2 else 1
        if (i == text.length) break
    }
    return rows
}
