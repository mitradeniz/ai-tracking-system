package com.aitrackingsystem.app

import androidx.compose.runtime.Composable

/** Copies a secret: marked as one, so that nothing shows it, and taken out of the clipboard again after CLIP_MS. */
@Composable
expect fun rememberSecretCopy(): (String) -> Unit

internal const val CLIP_MS = 30_000L

/** The files of the person that the vault writes or reads: the page of the recovery kit, and a table of passwords. They pick the place, the app never does. */
class KitFiles(
    /** Asks where to, and writes it there. "done": whether it was. */
    val save: (name: String, text: String, done: (Boolean) -> Unit) -> Unit,
    /** Asks which one, and reads it. Null: none was picked, or it could not be read. */
    val open: (read: (String?) -> Unit) -> Unit,
    /**
     * Asks for the file of another password manager and reads it where it is, without making a copy. Not called when none was picked;
     * null: it could not be read. At most one byte more than CSV_BYTES.
     */
    val table: (read: (ByteArray?) -> Unit) -> Unit,
)

@Composable
expect fun rememberKitFiles(): KitFiles

/**
 * For a phone that lets no app forbid a picture of its screen (iPhone). True while the screen is recorded or shown elsewhere;
 * "pictured": one was just taken. Android keeps the screen out of both (Unpictured).
 */
@Composable
expect fun watchedScreen(pictured: () -> Unit): Boolean
