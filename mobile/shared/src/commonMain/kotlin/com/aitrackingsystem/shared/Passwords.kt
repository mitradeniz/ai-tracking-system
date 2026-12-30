package com.aitrackingsystem.shared

/** What a made password is of. Without the signs that look like another one (0 O, 1 l I): some are typed from a screen. */
data class PasswordRule(val length: Int = 20, val digits: Boolean = true, val signs: Boolean = true) {
    companion object {
        val LENGTHS = 12..64
    }
}

/** Made at random, with at least one of each sort that was asked for, as sites want it. */
fun makePassword(rule: PasswordRule, random: (Int) -> ByteArray): String {
    val sorts = listOfNotNull("abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789".takeIf { rule.digits }, "!#%+-=?@_*".takeIf { rule.signs })
    val all = sorts.joinToString("")
    val length = rule.length.coerceIn(PasswordRule.LENGTHS)
    // Made anew until it fits, and not mended: so each that fits is as likely as any other.
    while (true) {
        val made = CharArray(length) { all[randomBelow(all.length, random)] }.concatToString()
        if (sorts.all { s -> made.any { it in s } }) return made
    }
}
