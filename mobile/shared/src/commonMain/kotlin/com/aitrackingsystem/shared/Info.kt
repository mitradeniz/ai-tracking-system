package com.aitrackingsystem.shared

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull

/*
 * The hub document "info" as the phone reads it, what a project is made of: the same rules as
 * packages/core/src/phone-info.ts, tested on the same examples ("info" in protocol/vectors/phone.json). All of it is
 * somebody else's words, shown as plain text. What this version does not know is left out; the rest counts.
 */

enum class TechKind(val wire: String) { Language("language"), Library("library"), Tool("tool") }
enum class CommandKind(val wire: String) { Test("test"), Build("build"), Check("check") }
enum class JobKind(val wire: String) { Test("test"), Build("build"), Check("check"), Deploy("deploy") }
enum class RunResult(val wire: String) { Success("success"), Failure("failure"), Cancelled("cancelled"), Skipped("skipped"), Running("running"), Other("other") }

/** Why there are no results from GitHub, or only older ones. */
enum class RunsProblem(val wire: String) {
    NoGit("noGit"), NoRemote("noRemote"), OtherHost("otherHost"), NoGh("noGh"), SignedOut("signedOut"), NoAccess("noAccess"), Offline("offline"), Failed("failed")
}

/** Why a file was left out. */
enum class FileProblem(val wire: String) { Syntax("syntax"), TooLarge("tooLarge"), Link("link"), Unreadable("unreadable") }

data class InfoTech(val kind: TechKind, val name: String, val versions: List<String> = emptyList())
data class InfoPart(val path: String, val name: String? = null, val about: String? = null, val uses: List<String> = emptyList())

/** "folder": where to type it; null: the code folder itself. "usual": it stands in no file, everybody types it with this tool. */
data class InfoCommand(val kind: CommandKind, val command: String, val folder: String? = null, val usual: Boolean = false)

/** When a workflow runs. "event" is GitHub's word. */
data class InfoEvent(val event: String, val branches: List<String> = emptyList(), val tags: List<String> = emptyList(), val cron: List<String> = emptyList())
data class InfoJob(val name: String, val kinds: List<JobKind> = emptyList())
data class InfoWorkflow(val name: String, val on: List<InfoEvent> = emptyList(), val jobs: List<InfoJob> = emptyList())
data class InfoRun(val workflow: String, val result: RunResult, val at: Long)
data class InfoBranch(val name: String, val main: Boolean = false, val current: Boolean = false, val results: List<InfoRun> = emptyList())
data class InfoProblem(val file: String, val why: FileProblem)

data class ProjectInfo(
    /** When a computer collected it (epoch ms). */
    val at: Long,
    val about: String? = null,
    val tech: List<InfoTech> = emptyList(),
    val parts: List<InfoPart> = emptyList(),
    val commands: List<InfoCommand> = emptyList(),
    val workflows: List<InfoWorkflow> = emptyList(),
    /** Other services there is a file for. */
    val others: List<String> = emptyList(),
    val runsProblem: RunsProblem? = null,
    /** When GitHub was asked for the results that are here. */
    val runsAt: Long? = null,
    val branches: List<InfoBranch> = emptyList(),
    val problems: List<InfoProblem> = emptyList(),
    /** The computer knows more than is here. */
    val more: Boolean = false,
)

/** The document as it came. "info" null: nothing was collected yet, or, with "broken", it cannot be read. "newer": an app wrote it that means more by it than this one understands. */
data class InfoDoc(val info: ProjectInfo? = null, val broken: Boolean = false, val newer: Boolean = false)

const val INFO_VERSION = 1

/** Longer than the computer writes it (PHONE_INFO_LIMITS): not taken. Lists are cut. */
private const val NAME = 120
private const val ABOUT = 240
private const val FEW = 3

private fun text(e: JsonElement?, most: Int = NAME): String? = word(e)?.takeIf { it.length <= most }?.let(::seenText)?.ifBlank { null }
private fun time(e: JsonElement?): Long? = word(e)?.let(::epochMs)
private fun yes(e: JsonElement?): Boolean = (e as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull == true
private fun <T> some(list: JsonElement?, most: Int, read: (JsonObject) -> T?): List<T> = readable((list as? JsonArray)?.let { JsonArray(it.take(most)) }) { e -> (e as? JsonObject)?.let(read) }.orEmpty()
private fun names(list: JsonElement?): List<String> = readable((list as? JsonArray)?.let { JsonArray(it.take(FEW)) }) { text(it) }.orEmpty()

/** Never fails, whatever came: what it cannot make anything of is "broken". */
fun readInfo(value: JsonElement): InfoDoc {
    val o = value as? JsonObject ?: return InfoDoc(broken = true)
    val newer = ((o["v"] as? JsonPrimitive)?.intOrNull ?: 0) > INFO_VERSION
    // What stands in the place of the information of a project that is not told about any more.
    if ((o.keys - "v").isEmpty()) return InfoDoc(newer = newer)
    val info = runCatching { readCollected(o) }.getOrNull()
    return InfoDoc(info, broken = info == null, newer = newer)
}

private fun readCollected(o: JsonObject): ProjectInfo? {
    // Without these it is another thing than what this version knows by that name.
    if (listOf("tech", "parts", "commands", "problems").any { o[it] !is JsonArray }) return null
    val ci = o["ci"] as? JsonObject ?: return null
    val runs = o["runs"] as? JsonObject ?: return null
    return ProjectInfo(
        at = time(o["at"]) ?: return null,
        about = text(o["about"], ABOUT),
        tech = some(o["tech"], 60) { t -> kind(t["kind"], TechKind.entries, TechKind::wire)?.let { k -> text(t["name"])?.let { InfoTech(k, it, names(t["versions"])) } } },
        parts = some(o["parts"], 40) { p -> text(p["path"])?.let { InfoPart(it, text(p["name"]), text(p["about"], ABOUT), names(p["uses"])) } },
        commands = some(o["commands"], 40) { c -> kind(c["kind"], CommandKind.entries, CommandKind::wire)?.let { k -> text(c["command"])?.let { InfoCommand(k, it, text(c["in"]), yes(c["usual"])) } } },
        workflows = some(ci["workflows"], 20) { w -> text(w["name"])?.let { InfoWorkflow(it, some(w["on"], 6, ::readEvent), some(w["jobs"], 12, ::readJob)) } },
        others = names(ci["others"]),
        // A problem this version does not know is one all the same.
        runsProblem = runs["problem"]?.let { kind(it, RunsProblem.entries, RunsProblem::wire) ?: RunsProblem.Failed },
        runsAt = time(runs["at"]),
        branches = some(runs["branches"], 2) { b -> text(b["name"])?.let { InfoBranch(it, yes(b["main"]), yes(b["current"]), some(b["results"], 20, ::readRun)) } },
        problems = some(o["problems"], 10) { p -> text(p["file"])?.let { InfoProblem(it, kind(p["why"], FileProblem.entries, FileProblem::wire) ?: FileProblem.Unreadable) } },
        more = yes(o["more"]),
    )
}

private fun <E> kind(e: JsonElement?, all: List<E>, wire: (E) -> String): E? = word(e)?.let { w -> all.find { wire(it) == w } }
private fun readEvent(e: JsonObject) = text(e["event"])?.let { InfoEvent(it, names(e["branches"]), names(e["tags"]), names(e["cron"])) }
private fun readJob(j: JsonObject) = text(j["name"])?.let { name -> InfoJob(name, readable(j["kinds"]) { k -> kind(k, JobKind.entries, JobKind::wire) }.orEmpty().distinct()) }
private fun readRun(r: JsonObject): InfoRun? = InfoRun(text(r["workflow"]) ?: return null, kind(r["result"], RunResult.entries, RunResult::wire) ?: RunResult.Other, time(r["at"]) ?: return null)

/** The command that has it collected again. It takes the project and nothing else. */
const val REFRESH = "project.refresh"

/** The name in UiState.busy while it is. */
fun refreshKey(project: String) = "$project/refresh"

/** Whether it can be collected again from here now, and why not. */
enum class InfoUpdate {
    Ready, Working,

    /** There is no connection to the hub. */
    NoHub,
    ComputerOff,

    /** No board came yet: which computer to ask is not known. */
    NoBoard,

    /** The board does not name the command: that computer's app is from before it, or its settings do not let it through. Which one it does not say. */
    NotTaken,
}

fun UiState.infoUpdate(p: ProjectView): InfoUpdate = when {
    refreshKey(p.id) in busy -> InfoUpdate.Working
    link != Link.Live -> InfoUpdate.NoHub
    p.on == false -> InfoUpdate.ComputerOff
    p.board == null -> InfoUpdate.NoBoard
    REFRESH !in p.board.can -> InfoUpdate.NotTaken
    else -> InfoUpdate.Ready
}

/** What the codes of this command's result mean; those of the others speak of a chat. Null: as for every command. */
internal fun infoRefusal(code: String?): Say? = when (code) {
    "busy" -> Say.InfoBusy
    "elsewhere" -> Say.InfoElsewhere
    "noFolder" -> Say.InfoNoFolder
    "tooWide" -> Say.InfoTooWide
    "slow" -> Say.InfoSlow
    "failed" -> Say.InfoFailed
    else -> null
}
