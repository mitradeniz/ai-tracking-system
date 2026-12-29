package com.aitrackingsystem.app

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.aitrackingsystem.app.res.*
import com.aitrackingsystem.shared.CsvFile
import com.aitrackingsystem.shared.CsvLine
import com.aitrackingsystem.shared.CsvProblem
import com.aitrackingsystem.shared.TakenIn
import com.aitrackingsystem.shared.VaultHeld
import com.aitrackingsystem.shared.nowMillis
import com.aitrackingsystem.shared.readCsv
import com.aitrackingsystem.shared.seenText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** More names than this say nothing more. */
private const val NAMED = 50

/**
 * Taking in what another password manager wrote. The file is read into memory and stays where it is: the app makes no copy of it, and
 * leaves it to the person to delete it. What was read is forgotten when the vault is locked again (VaultPages.locked).
 */
@Composable
internal fun Vaulted.Take() {
    Title(stringResource(Res.string.vault_take), 24.sp)
    val file = pages.take
    val done = pages.taken
    when {
        done != null -> Taken(done)
        file == null -> Pick()
        !v.open -> Panel {
            Text(stringResource(Res.string.vault_take_read), color = Look.current.colors.strong)
            Do(Res.string.vault_unlock, main = true) { model.unlock() }
        }
        else -> Look(file)
    }
}

@Composable
private fun Vaulted.Pick() {
    var problem by remember { mutableStateOf<CsvProblem?>(null) }
    Text(stringResource(Res.string.vault_take_text))
    Panel(edge = Look.current.colors.bad) {
        Text(stringResource(Res.string.vault_take_plain), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Text(stringResource(Res.string.vault_take_plain_text), color = Look.current.colors.strong)
    }
    problem?.let {
        Warn(
            stringResource(
                when (it) {
                    CsvProblem.TooLarge -> Res.string.vault_take_large
                    CsvProblem.Broken -> Res.string.vault_take_broken
                    CsvProblem.NoColumns -> Res.string.vault_take_columns
                    CsvProblem.Empty -> Res.string.vault_take_empty
                },
            ),
        )
    }
    MainButton(stringResource(Res.string.vault_take_pick), Modifier.fillMaxWidth(), v.writes && !v.busy) {
        files.table { bytes ->
            start {
                val read = withContext(Dispatchers.Default) { bytes?.let(::readCsv).also { bytes?.fill(0) } } ?: CsvFile(emptyList(), 0, CsvProblem.Broken)
                problem = read.problem
                pages.touched(nowMillis())
                if (read.problem == null) {
                    pages.take = read
                    pages.takeLost = read.lost
                }
            }
        }
    }
}

/** What would be taken in: names and accounts, no password. */
@Composable
private fun Vaulted.Look(file: CsvFile) {
    LaunchedEffect(file) { pages.takeSeen = true }
    // Of this very file and vault: what was sorted before is not to be taken in for a moment longer (produceState would keep it).
    var sorted by remember(file, v.items) { mutableStateOf<Pair<List<CsvLine>, List<CsvLine>>?>(null) }
    LaunchedEffect(file, v.items) { sorted = withContext(Dispatchers.Default) { VaultHeld(v.items).let { held -> file.lines.partition { it in held } } } }
    val (there, new) = sorted ?: return Small(stringResource(Res.string.vault_working))
    val all = if (pages.takeAll) file.lines else new
    Panel {
        Text(stringResource(Res.string.vault_take_found, file.lines.size), color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        if (file.left > 0) Text(stringResource(Res.string.vault_take_left, file.left), color = Look.current.colors.warn)
        if (there.isNotEmpty()) {
            Text(stringResource(Res.string.vault_take_there, there.size))
            Check(stringResource(Res.string.vault_take_also), pages.takeAll) { pages.takeAll = it; touched() }
        }
        file.lines.filter { it.badCode }.takeIf { it.isNotEmpty() }?.let { Text(stringResource(Res.string.vault_take_codes, names(it.map(CsvLine::title))), color = Look.current.colors.warn) }
        Lost()
        if (all.any { it.password.isNotEmpty() && it.code != null }) Small(stringResource(Res.string.vault_one_factor))
        Small(stringResource(Res.string.vault_not_these))
    }
    Do(Res.string.vault_take_yes, all.isNotEmpty() && v.writes, main = true) {
        val drafts = all.map(CsvLine::draft)
        val now = model.takeIn(drafts)
        val so = pages.takenSoFar + now
        if (now.done == drafts.size) {
            pages.forgetTake()
            pages.taken = so
        } else if (pages.take === file && now.done > 0) {
            // Stopped halfway: only what is not in yet is still here.
            pages.take = file.without(all.take(now.done))
            pages.takenSoFar = so
        }
    }
    if (all.isNotEmpty()) Panel(padding = PaddingValues(0.dp), gap = 0) {
        all.take(NAMED).forEachIndexed { i, l ->
            if (i > 0) HorizontalDivider(color = Look.current.colors.line)
            Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp)) {
                Text(line(l.title), color = Look.current.colors.strong)
                if (l.account.isNotEmpty()) Small(line(l.account))
            }
        }
    }
    if (all.size > NAMED) Small(stringResource(Res.string.vault_take_more, all.size - NAMED))
}

@Composable
private fun Vaulted.Taken(done: TakenIn) {
    Panel {
        Text(stringResource(Res.string.vault_taken, done.taken), color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        if (done.tooLong.isNotEmpty()) Text(stringResource(Res.string.vault_taken_long, names(done.tooLong)), color = Look.current.colors.warn)
        Lost()
    }
    Panel(edge = Look.current.colors.bad) {
        Text(stringResource(Res.string.vault_taken_delete), Modifier.semantics { heading() }, color = Look.current.colors.strong, fontWeight = FontWeight.Bold)
        Text(stringResource(Res.string.vault_taken_delete_text), color = Look.current.colors.strong)
    }
    MainButton(stringResource(Res.string.vault_taken_yes), Modifier.fillMaxWidth()) { pages.taken = null; pages.page = VaultPages.Page.List }
}

/** Before the person deletes the file: what is only there. */
@Composable
private fun Vaulted.Lost() {
    if (pages.takeLost.isNotEmpty()) Text(stringResource(Res.string.vault_take_lost, names(pages.takeLost)), color = Look.current.colors.warn)
}

/** From a file: on one line, and nothing unseen in it. */
private fun line(text: String) = seenText(text).replace(Regex("\\s+"), " ")
private fun names(all: List<String>) = all.take(NAMED).joinToString(", ", transform = ::line) + if (all.size > NAMED) ", …" else ""
