package com.aitrackingsystem.app

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.aitrackingsystem.shared.AppModel
import com.aitrackingsystem.shared.ProjectView
import com.aitrackingsystem.shared.UiState

/** The app: set up (pair with a computer), then projects, each with its board and its manager. */
@Composable
fun App(model: AppModel) {
    val state by model.state.collectAsState()
    MaterialTheme(colorScheme = darkColorScheme()) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().padding(16.dp)) {
                state.message?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.clickable { model.dismissMessage() })
                    Spacer(Modifier.height(8.dp))
                }
                when (state.stage) {
                    UiState.Stage.Setup -> Setup(state, model)
                    UiState.Stage.Waiting -> Waiting(state)
                    UiState.Stage.Ready -> {
                        val selected = state.projects.find { it.project.id == state.selected }
                        if (selected == null) Projects(state, model) else Project(selected, model)
                    }
                }
            }
        }
    }
}

@Composable
private fun Setup(state: UiState, model: AppModel) {
    var url by remember { mutableStateOf(state.hubUrl.ifBlank { "https://hub.aitrackingsystem.com" }) }
    var name by remember { mutableStateOf(state.name.ifBlank { "Phone" }) }
    Text("Connect to your hub", style = MaterialTheme.typography.headlineSmall)
    Spacer(Modifier.height(12.dp))
    OutlinedTextField(url, { url = it }, label = { Text("Hub address") }, modifier = Modifier.fillMaxWidth())
    OutlinedTextField(name, { name = it }, label = { Text("This phone's name") }, modifier = Modifier.fillMaxWidth())
    Spacer(Modifier.height(12.dp))
    Button(onClick = { model.register(url.trim(), name.trim()) }) { Text("Register") }
    Spacer(Modifier.height(12.dp))
    Text("This phone's code: ${state.code}", style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Waiting(state: UiState) {
    Text("Waiting for approval", style = MaterialTheme.typography.headlineSmall)
    Spacer(Modifier.height(12.dp))
    Text("On your computer run:")
    Text("aitrack cloud approve", style = MaterialTheme.typography.bodyLarge)
    Text(state.code, style = MaterialTheme.typography.headlineMedium)
    Spacer(Modifier.height(12.dp))
    Text("Type the code from this screen. It belongs to this phone's key alone.", style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Projects(state: UiState, model: AppModel) {
    Text("Projects", style = MaterialTheme.typography.headlineSmall)
    Spacer(Modifier.height(8.dp))
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(state.projects, key = { it.project.id }) { p ->
            Card(Modifier.fillMaxWidth().clickable { model.select(p.project.id) }) {
                Column(Modifier.padding(12.dp)) {
                    Text(p.project.name, style = MaterialTheme.typography.titleMedium)
                    val c = p.board?.counts.orEmpty()
                    Text("${c["done"] ?: 0}/${c["total"] ?: 0} done · ${c["blocked"] ?: 0} blocked · ${c["review"] ?: 0} in review", style = MaterialTheme.typography.bodySmall)
                    if (p.manager?.running == true) Text("The manager is looking…", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
private fun Project(view: ProjectView, model: AppModel) {
    var tab by remember { mutableStateOf(0) }
    val id = view.project.id
    Row {
        TextButton(onClick = { model.select(null) }) { Text("‹ Projects") }
    }
    Text(view.project.name, style = MaterialTheme.typography.headlineSmall)
    Row {
        TextButton(onClick = { tab = 0 }) { Text(if (tab == 0) "• Board" else "Board") }
        TextButton(onClick = { tab = 1 }) { Text(if (tab == 1) "• Manager" else "Manager") }
    }
    if (tab == 0) Board(view, model) else Manager(view, model)
    Spacer(Modifier.height(8.dp))
    OutlinedButton(onClick = { model.send(id, "stop.all") }) { Text("Stop all runs") }
}

@Composable
private fun Board(view: ProjectView, model: AppModel) {
    val tasks = view.board?.tasks.orEmpty().sortedBy { order(it.status) }
    LazyColumn(Modifier.fillMaxWidth().height(480.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items(tasks, key = { it.id }) { t ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(10.dp)) {
                    Text("${t.id} · ${t.status}${t.agent?.let { " · $it" } ?: ""}", style = MaterialTheme.typography.labelMedium)
                    Text(t.title, style = MaterialTheme.typography.bodyMedium)
                    (t.reason ?: t.last)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    if (t.status == "blocked" || t.status == "review") {
                        Row {
                            TextButton(onClick = { model.send(view.project.id, "task.handBack", mapOf("task" to t.id)) }) { Text("Hand to the manager") }
                        }
                    }
                }
            }
        }
    }
}

private fun order(status: String) = when (status) {
    "blocked", "failed" -> 0
    "review" -> 1
    "in_progress", "dispatched" -> 2
    "ready" -> 3
    "waiting" -> 4
    else -> 5
}

@Composable
private fun Manager(view: ProjectView, model: AppModel) {
    var text by remember { mutableStateOf("") }
    val m = view.manager
    if (m?.running == true) {
        Row {
            Text("Looking…", modifier = Modifier.padding(end = 8.dp))
            OutlinedButton(onClick = { model.send(view.project.id, "manager.stop", mapOf("then" to "leave")) }) { Text("Stop") }
        }
    }
    LazyColumn(Modifier.fillMaxWidth().height(380.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items(m?.log.orEmpty(), key = { it.id }) { r ->
            Column {
                r.message?.let { Text("You: $it", style = MaterialTheme.typography.bodyMedium) }
                Text("Manager: ${r.reply ?: r.summary ?: r.error ?: r.state}", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    OutlinedTextField(text, { text = it }, label = { Text("Write to the manager") }, modifier = Modifier.fillMaxWidth())
    Button(enabled = text.isNotBlank(), onClick = {
        model.send(view.project.id, "manager.message", mapOf("text" to text.trim()))
        text = ""
    }) { Text("Send") }
}
