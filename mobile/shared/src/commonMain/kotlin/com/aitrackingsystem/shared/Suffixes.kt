package com.aitrackingsystem.shared

private val RULES: Set<String> by lazy(::suffixRules)

/**
 * The part of a site's name that one owner has: "shop.example.com" and "www.example.com" are both of "example.com", while "a.github.io" and
 * "b.github.io" belong to two. By the Public Suffix List that is in the app (SuffixList.kt). Null: the name is itself one that many share, or
 * the list does not know what it ends with. Then nothing is guessed, and only the very same name counts.
 */
internal fun domainOf(host: String): String? {
    if (!isHost(host)) return null
    val labels = host.split('.')
    fun from(i: Int) = labels.drop(i).joinToString(".")
    // The longest rule counts, but for an exception, which counts before all.
    for (i in labels.indices) if ("!${from(i)}" in RULES) return from(i)
    val suffix = labels.indices.firstOrNull { from(it) in RULES || it + 1 < labels.size && "*.${from(it + 1)}" in RULES } ?: return null
    return if (suffix == 0) null else from(suffix - 1)
}
