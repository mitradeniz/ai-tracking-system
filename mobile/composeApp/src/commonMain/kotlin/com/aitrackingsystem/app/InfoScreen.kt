package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.CommandKind
import com.aitrackingsystem.shared.FileProblem
import com.aitrackingsystem.shared.InfoBranch
import com.aitrackingsystem.shared.InfoCommand
import com.aitrackingsystem.shared.InfoEvent
import com.aitrackingsystem.shared.InfoPart
import com.aitrackingsystem.shared.InfoTech
import com.aitrackingsystem.shared.InfoUpdate
import com.aitrackingsystem.shared.InfoWorkflow
import com.aitrackingsystem.shared.JobKind
import com.aitrackingsystem.shared.ProjectInfo
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.RunResult
import com.aitrackingsystem.shared.RunsProblem
import com.aitrackingsystem.shared.TechKind
import com.aitrackingsystem.shared.UiState
import com.aitrackingsystem.shared.infoUpdate
import org.jetbrains.compose.resources.stringResource

/** What the project is made of, as its files say it. Collected when somebody asks for it, so the date stands first. */
@Composable
fun InfoScreen(view: ProjectView, state: UiState, desk: Desk) = Scrolling {
    BackTo(view.shownName()) { desk.go(Place.Project) }
    Title(stringResource(Res.string.info_title), 22.sp)
    val doc = view.info
    val info = doc?.info
    Panel(gap = 10) {
        Text(
            when {
                info != null -> clockText(info.at).let { at -> view.infoFrom?.let { stringResource(Res.string.info_updated_by, at, it) } ?: stringResource(Res.string.info_updated, at) }
                doc == null -> stringResource(Res.string.info_not_here)
                doc.broken -> stringResource(if (doc.newer) Res.string.info_broken_newer else Res.string.info_broken)
                else -> stringResource(Res.string.info_never)
            },
            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = Look.current.colors.strong,
        )
        if (info != null && doc.newer) Small(stringResource(Res.string.info_newer), color = Look.current.colors.warn)
        Update(state.infoUpdate(view)) { desk.refresh(view.id) }
    }
    if (info != null) Collected(info)
}

/** The button, or why there is none. */
@Composable
private fun Update(now: InfoUpdate, update: () -> Unit) {
    val why = when (now) {
        InfoUpdate.Ready -> return MainButton(stringResource(Res.string.info_update), Modifier.fillMaxWidth(), onClick = update)
        InfoUpdate.Working -> {
            MainButton(stringResource(Res.string.info_updating), Modifier.fillMaxWidth(), enabled = false) {}
            Res.string.info_updating_text
        }
        InfoUpdate.NoHub -> Res.string.info_no_hub
        InfoUpdate.ComputerOff -> Res.string.info_computer_off
        InfoUpdate.NoBoard -> Res.string.info_no_board
        InfoUpdate.NotTaken -> Res.string.info_not_taken
    }
    Small(stringResource(why))
}

@Composable
private fun Collected(info: ProjectInfo) {
    info.about?.let { Text(it) }
    if (info.problems.isNotEmpty()) Section(stringResource(Res.string.info_problems)) {
        for (p in info.problems) Column {
            Mono(p.file)
            Small(stringResource(when (p.why) {
                FileProblem.Syntax -> Res.string.info_problem_syntax
                FileProblem.TooLarge -> Res.string.info_problem_too_large
                FileProblem.Link -> Res.string.info_problem_link
                FileProblem.Unreadable -> Res.string.info_problem_unreadable
            }))
        }
    }
    Section(stringResource(Res.string.info_tech)) {
        if (info.tech.isEmpty()) Small(stringResource(Res.string.info_no_tech))
        for ((kind, title) in listOf(TechKind.Language to Res.string.info_languages, TechKind.Library to Res.string.info_libraries, TechKind.Tool to Res.string.info_tools)) {
            val some = info.tech.filter { it.kind == kind }
            if (some.isNotEmpty()) Part(stringResource(title)) { Some("tech$kind", some) { TechRow(it) } }
        }
    }
    Section(stringResource(Res.string.info_parts)) {
        if (info.parts.isEmpty()) Small(stringResource(Res.string.info_no_parts))
        Some("parts", info.parts) { PartRow(it) }
    }
    Section(stringResource(Res.string.info_ci)) { Ci(info) }
    Section(stringResource(Res.string.info_commands)) {
        if (info.commands.isEmpty()) Small(stringResource(Res.string.info_no_commands)) else Small(stringResource(Res.string.info_commands_text))
        for ((kind, title) in listOf(CommandKind.Test to Res.string.info_commands_test, CommandKind.Build to Res.string.info_commands_build, CommandKind.Check to Res.string.info_commands_check)) {
            val some = info.commands.filter { it.kind == kind }
            if (some.isNotEmpty()) Part(stringResource(title)) { Some("commands$kind", some) { CommandRow(it) } }
        }
    }
    if (info.more) Small(stringResource(Res.string.info_more))
}

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Title(title, 17.sp)
    Panel(gap = 14, content = content)
}

@Composable
private fun Part(title: String, content: @Composable ColumnScope.() -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    Small(title, Modifier.semantics { heading() })
    content()
}

@Composable
private fun Mono(text: String) = Text(text, color = Look.current.colors.strong, fontFamily = monoFont(), fontSize = 14.sp)

/** The first ones; the others when the person asks, so that a long list does not push away what is below it. */
@Composable
private fun <T> ColumnScope.Some(key: String, all: List<T>, row: @Composable (T) -> Unit) {
    var open by rememberSaveable(key) { mutableStateOf(false) }
    val few = !open && all.size > FIRST + 1
    for (x in if (few) all.take(FIRST) else all) row(x)
    if (few) PlainButton(stringResource(Res.string.info_all, all.size), Modifier.align(Alignment.CenterHorizontally)) { open = true }
}

private const val FIRST = 6

/** What it is and, at the end of the line, which; one below the other in large type. */
@Composable
private fun Line(name: String, end: String?) {
    val c = Look.current.colors
    if (wide) Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp)) {
        Text(name, Modifier.weight(1f).alignByBaseline(), color = c.strong)
        end?.let { Small(it, Modifier.widthIn(max = 160.dp).alignByBaseline(), align = TextAlign.End) }
    } else Column {
        Text(name, color = c.strong)
        end?.let { Small(it) }
    }
}

@Composable
private fun TechRow(t: InfoTech) = Line(t.name, t.versions.joinToString(" · ").ifEmpty { null })

@Composable
private fun PartRow(p: InfoPart) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Mono(p.path)
    listOfNotNull(p.name, p.uses.joinToString(", ").ifEmpty { null }).joinToString(" · ").ifEmpty { null }?.let { Small(it) }
    p.about?.let { Text(it) }
}

@Composable
private fun CommandRow(c: InfoCommand) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Mono(c.command)
    listOfNotNull(c.folder?.let { stringResource(Res.string.info_in, it) }, if (c.usual) stringResource(Res.string.info_usual) else null).joinToString(" · ").ifEmpty { null }?.let { Small(it) }
}

@Composable
private fun ColumnScope.Ci(info: ProjectInfo) {
    if (info.workflows.isEmpty()) Small(stringResource(if (info.problems.any { it.file.startsWith(".github/") }) Res.string.info_ci_unread else Res.string.info_no_ci))
    if (info.others.isNotEmpty()) Small(stringResource(Res.string.info_ci_others, info.others.joinToString(", ")))
    Some("workflows", info.workflows.withIndex().toList()) { (i, w) ->
        if (i > 0) HorizontalDivider(color = Look.current.colors.line)
        Workflow(w)
    }
    // Without a workflow there is nothing to say about results.
    if (info.branches.isEmpty() && info.workflows.isEmpty()) return
    HorizontalDivider(color = Look.current.colors.line)
    Part(stringResource(Res.string.info_results)) {
        info.runsProblem?.let { problem ->
            val old = info.runsAt?.takeIf { info.branches.isNotEmpty() }?.let { stringResource(Res.string.info_runs_old, clockText(it)) }
            Small(listOfNotNull(stringResource(problemText(problem)), old).joinToString(" "), color = Look.current.colors.warn)
        }
        for (b in info.branches) Branch(b)
    }
}

@Composable
private fun Workflow(w: InfoWorkflow) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    Text(w.name, color = Look.current.colors.strong, fontWeight = FontWeight.Medium)
    Small(if (w.on.isEmpty()) stringResource(Res.string.info_runs_never) else stringResource(Res.string.info_runs_on, w.on.map { eventText(it) }.joinToString(", ")))
    for (j in w.jobs) Line(j.name, (if (j.kinds.isEmpty()) listOf(Res.string.info_job_unknown) else j.kinds.map(::jobText)).map { stringResource(it) }.joinToString(", "))
}

@Composable
private fun Branch(b: InfoBranch) = Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    val c = Look.current.colors
    Mono(b.name)
    listOfNotNull(if (b.main) stringResource(Res.string.info_main_branch) else null, if (b.current) stringResource(Res.string.info_current_branch) else null).joinToString(", ").ifEmpty { null }?.let { Small(it) }
    if (b.results.isEmpty()) Small(stringResource(Res.string.info_no_runs))
    for (r in b.results) Column {
        // The word says it, the colour only repeats it.
        Text("${r.workflow}: ${stringResource(resultText(r.result))}", color = if (r.result == RunResult.Failure) c.bad else c.strong)
        Small(clockText(r.at))
    }
}

@Composable
private fun eventText(e: InfoEvent): String {
    val name = when (e.event) {
        "push" -> Res.string.info_on_push
        "pull_request", "pull_request_target" -> Res.string.info_on_pull_request
        "schedule" -> Res.string.info_on_schedule
        "workflow_dispatch" -> Res.string.info_on_by_hand
        "release" -> Res.string.info_on_release
        "workflow_call" -> Res.string.info_on_call
        "workflow_run" -> Res.string.info_on_run
        else -> null
    }
    val more = listOf(Res.string.info_on_branches to e.branches.joinToString(", "), Res.string.info_on_tags to e.tags.joinToString(", "), Res.string.info_on_cron to e.cron.joinToString(" · "))
        .filter { it.second.isNotEmpty() }.map { (text, names) -> stringResource(text, names) }.joinToString("; ")
    return (name?.let { stringResource(it) } ?: e.event) + if (more.isEmpty()) "" else " ($more)"
}

private fun jobText(kind: JobKind) = when (kind) {
    JobKind.Test -> Res.string.info_job_test
    JobKind.Build -> Res.string.info_job_build
    JobKind.Check -> Res.string.info_job_check
    JobKind.Deploy -> Res.string.info_job_deploy
}

private fun resultText(result: RunResult) = when (result) {
    RunResult.Success -> Res.string.info_result_success
    RunResult.Failure -> Res.string.info_result_failure
    RunResult.Cancelled -> Res.string.info_result_cancelled
    RunResult.Skipped -> Res.string.info_result_skipped
    RunResult.Running -> Res.string.info_result_running
    RunResult.Other -> Res.string.info_result_other
}

private fun problemText(problem: RunsProblem) = when (problem) {
    RunsProblem.NoGit -> Res.string.info_runs_no_git
    RunsProblem.NoRemote -> Res.string.info_runs_no_remote
    RunsProblem.OtherHost -> Res.string.info_runs_other_host
    RunsProblem.NoGh -> Res.string.info_runs_no_gh
    RunsProblem.SignedOut -> Res.string.info_runs_signed_out
    RunsProblem.NoAccess -> Res.string.info_runs_no_access
    RunsProblem.Offline -> Res.string.info_runs_offline
    RunsProblem.Failed -> Res.string.info_runs_failed
}
