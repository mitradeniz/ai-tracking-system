package com.aitrackingsystem.app

import androidx.compose.runtime.snapshots.SnapshotStateMap
import com.aitrackingsystem.shared.Access
import com.aitrackingsystem.shared.ChatRequest
import com.aitrackingsystem.shared.Phone
import com.aitrackingsystem.shared.Waiting
import com.aitrackingsystem.shared.busyKey
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** What the screens share: the way around, what is half written, and the commands about a task. */
class Desk(
    val phone: Phone,
    /** Half-written answers by their key: they stay when the screen is left, and until the computer took them. */
    val drafts: SnapshotStateMap<String, String>,
    private val scope: CoroutineScope,
    val go: (Place) -> Unit,
    val open: (project: String, task: String) -> Unit,
    /** Asks whether these projects shall stop. */
    val stop: (projects: List<String>) -> Unit,
    /** To what waits, at this one of them. */
    val seek: (ask: String) -> Unit = {},
) {
    fun pick(project: String, waiting: Waiting, choice: Int) {
        scope.launch { phone.answer(project, waiting, choice = choice) }
    }

    fun answer(project: String, waiting: Waiting) = sendDraft(waiting.id) { phone.answer(project, waiting, text = it) }

    fun reply(project: String, task: String) = sendDraft(busyKey(project, task, "task.reply")) { phone.reply(project, task, it) }

    private fun sendDraft(key: String, send: suspend (String) -> Boolean) {
        val text = drafts[key]?.trim()?.ifEmpty { null } ?: return
        scope.launch { if (send(text)) drafts.remove(key) }
    }

    fun act(project: String, task: String, action: String) {
        scope.launch { phone.act(project, task, action) }
    }

    fun access(project: String, chat: String, access: Access) {
        scope.launch { phone.setAccess(project, chat, access) }
    }

    fun decide(project: String, request: ChatRequest, approve: Boolean) {
        scope.launch { phone.decide(project, request, approve) }
    }

    fun refresh(project: String) {
        scope.launch { phone.refreshInfo(project) }
    }

    fun later(project: String, task: String, at: Long?) {
        scope.launch { phone.later(project, task, at) }
    }
}
