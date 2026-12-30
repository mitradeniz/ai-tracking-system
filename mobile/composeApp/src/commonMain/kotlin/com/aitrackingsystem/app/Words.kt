package com.aitrackingsystem.app

import androidx.compose.runtime.Composable
import com.aitrackingsystem.app.res.Res
import com.aitrackingsystem.app.res.allStringResources
import org.jetbrains.compose.resources.ExperimentalResourceApi
import org.jetbrains.compose.resources.StringResource
import org.jetbrains.compose.resources.getString as read
import org.jetbrains.compose.resources.stringResource as show

/** What this phone asks for before its strong key signs, where the texts name it: "Face ID" or "Touch ID". Null: a fingerprint, as the texts have it. */
expect val asksFor: String?

/*
 * The screens and dialogs take their texts here and not from the library: these two have the library's names, and are found first
 * when a file does not import them. A text that speaks of the fingerprint has a second one for the iPhone, called the same with
 * "_apple" at its end, where %9$s is the name of what it asks for. TextsTest looks after both.
 */

@Composable
fun stringResource(text: StringResource, vararg args: Any): String = text.on(asksFor).let { show(it, *args.inTo(it, asksFor)) }

suspend fun getString(text: StringResource, vararg args: Any): String = text.on(asksFor).let { read(it, *args.inTo(it, asksFor)) }

private const val APPLE = "_apple"

/** The text itself, or the one for a phone that asks for "name". */
@OptIn(ExperimentalResourceApi::class)
internal fun StringResource.on(name: String?): StringResource = if (name == null) this else Res.allStringResources[key + APPLE] ?: this

/** What a text is filled with; only one written for the iPhone takes the name too, as the ninth. */
internal fun Array<out Any>.inTo(text: StringResource, name: String?): Array<out Any> =
    if (name == null || !text.key.endsWith(APPLE)) this else Array(9) { if (it == 8) name else getOrElse(it) { "" } }
