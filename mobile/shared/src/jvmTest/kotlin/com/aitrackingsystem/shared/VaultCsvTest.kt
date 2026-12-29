package com.aitrackingsystem.shared

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Files as other password managers write them. Everything in them is made up. */
class VaultCsvTest {
    private fun read(text: String) = readCsv(text.encodeToByteArray())
    private fun one(text: String) = read(text).also { assertNull(it.problem) }.lines.single()

    @Test
    fun eachPasswordManagersOwnColumnsAreKnown() {
        val google = one("name,url,username,password,note\nShop,https://shop.example.com/login,me@example.com,made-up-1,a note\n")
        assertEquals(CsvLine("Shop", "me@example.com", listOf("https://shop.example.com/login"), password = "made-up-1", note = "a note"), google)
        val firefox = one("\"url\",\"username\",\"password\",\"httpRealm\",\"formActionOrigin\",\"guid\",\"timeCreated\",\"timeLastUsed\",\"timePasswordChanged\"\r\n\"https://shop.example.com\",\"me\",\"made-up-2\",,\"https://shop.example.com\",\"{0}\",\"1\",\"2\",\"3\"\r\n")
        assertEquals("shop.example.com" to "made-up-2", firefox.title to firefox.password)
        val apple = one("Title,URL,Username,Password,Notes,OTPAuth\nshop.example.com (me),https://shop.example.com/,me,made-up-3,,otpauth://totp/Shop:me?secret=MADEUPTOTPSECRET&issuer=Shop\n")
        assertEquals(Totp("MADEUPTOTPSECRET"), apple.code)
        val bitwarden = one("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWork,,login,Shop,,,0,\"https://shop.example.com,https://pay.example.com/a,b\",me,made-up-4,MADEUPTOTPSECRET\n")
        assertEquals(listOf("https://shop.example.com", "https://pay.example.com/a,b") to listOf("Work"), bitwarden.sites to bitwarden.tags)
        assertEquals(Totp("MADEUPTOTPSECRET"), bitwarden.code)
        val onePassword = one("Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nShop,https://shop.example.com,me,made-up-5,,false,false,home;work,\n")
        assertEquals(listOf("home", "work"), onePassword.tags)
        val lastPass = read("url,username,password,totp,extra,name,grouping,fav\nhttps://shop.example.com,me,made-up-6,,,Shop,Home,0\nhttp://sn,,,,only a note,A note,,0\n").lines
        assertEquals(listOf("made-up-6", ""), lastPass.map { it.password })
        assertEquals(CsvLine("A note", note = "only a note"), lastPass[1])
        val keePass = one("\"Group\",\"Title\",\"Username\",\"Password\",\"URL\",\"Notes\",\"TOTP\",\"Icon\",\"Last Modified\",\"Created\"\n\"Root/Mail\",\"Shop\",\"me\",\"made-up-7\",\"https://shop.example.com\",\"\",\"\",\"0\",\"\",\"\"\n")
        assertEquals("Shop" to listOf("Root/Mail"), keePass.title to keePass.tags)
        val dashlane = one("username,username2,username3,title,password,note,url,category,otpUrl\nme,,,Shop,made-up-8,,shop.example.com,Home,\n")
        assertEquals(listOf("https://shop.example.com"), dashlane.sites)
        // Proton names both, and only one of them is filled in often.
        assertEquals("me@example.com", one("type,name,url,email,username,password,note,totp,createTime,modifyTime,vault\nlogin,Shop,https://shop.example.com,me@example.com,,made-up-9,,,1,2,Personal\n").account)
    }

    @Test
    fun aPasswordStaysAsItIsWritten() {
        for (p in listOf(" blanks ", "a,b", "say \"x\"", "two\nlines", "two\r\nlines", "ğüşiöç İı", "=1+1", "'quoted'", "\\", "%00", ";")) {
            val said = "name,password\r\nShop,\"${p.replace("\"", "\"\"")}\"\r\n"
            assertEquals(p, one(said).password)
        }
        assertEquals("a\"b", one("name,password\nShop,a\"b").password)
        // Another sign between the columns, and the mark that some programs put first.
        assertEquals("a,b", one("\uFEFFname;password\nShop;a,b\n").password)
        assertEquals("a;b", one("name\tpassword\nShop\ta;b").password)
    }

    @Test
    fun nothingIsGuessed() {
        fun problem(text: String) = read(text).problem
        assertEquals(CsvProblem.NoColumns, problem(""))
        assertEquals(CsvProblem.NoColumns, problem("Shop,https://shop.example.com,me,made-up-1\n"))
        assertEquals(CsvProblem.NoColumns, problem("name,password,password\nShop,made-up-1,made-up-2\n"))
        assertEquals(CsvProblem.Broken, problem("name,password\nShop,\"made-up-1\nMail,made-up-2\n"))
        assertEquals(CsvProblem.Broken, problem("name,password\nShop,\"made\"-up\n"))
        assertEquals(CsvProblem.Empty, problem("name,password\n\n"))
        assertEquals(CsvProblem.Broken, readCsv(byteArrayOf(0x50, 0x4b, 3, 4, 0xff.toByte(), 0xfe.toByte())).problem)
        assertEquals(CsvProblem.TooLarge, readCsv(ByteArray(CSV_BYTES + 1)).problem)
        // A comma too many moves what is in the columns: such a line is left out, and counted. So is one without a secret.
        val some = read("name,password,note\nShop,made,up,1\nMail,made-up-2,\nNothing,,\n\nShort,made-up-3\n")
        assertEquals(listOf("Mail"), some.lines.map { it.title })
        assertEquals(3, some.left)
        // The same twice is one; another password is another.
        assertEquals(2, read("name,password\nShop,made-up-1\nShop,made-up-1\nShop,made-up-2\n").lines.size)
    }

    @Test
    fun aFileMadeToHurtEndsSoon() {
        fun problem(text: String) = read(text).problem
        val begun = System.nanoTime()
        assertEquals(CsvProblem.Empty, problem("name,password\n" + "\n".repeat(8_000_000)))
        assertEquals(CsvProblem.TooLarge, problem("name,password\n" + "a,b\n".repeat(CSV_LINES + 1)))
        assertNull(problem("name,password\n" + "a,b\n".repeat(CSV_LINES)))
        assertEquals(CsvProblem.Broken, problem("name,password\n" + ",".repeat(8_000_000)))
        for (cell in listOf(" ".repeat(4_000_000), "a".repeat(4_000_000), "a://".repeat(1_000_000))) assertEquals(1, read("name,url,password\nShop,$cell,p\n").let { it.lines.size + it.left })
        assertTrue(System.nanoTime() - begun < 20_000_000_000, "it takes no longer than reading it does")
    }

    @Test
    fun severalAddressesInOneColumn() {
        fun sites(cell: String) = one("name,url,password\nShop,\"$cell\",p\n").sites
        assertEquals(listOf("https://a.example.com", "https://b.example.com/x,y"), sites("https://a.example.com, https://b.example.com/x,y"))
        assertEquals(listOf("https://a.example.com/x y", "http://b.example.com"), sites("https://a.example.com/x y \n http://b.example.com"))
        assertEquals(listOf("https://a.example.com/?to=https://b.example.com"), sites("https://a.example.com/?to=https://b.example.com"))
        assertEquals(listOf("https://a.example.com"), sites("a.example.com"))
    }

    @Test
    fun whatIsNotTakenInIsNamed() {
        val file = read("folder,favorite,type,name,notes,Custom Fields,url,additional_urls,username,email,password\n,1,login,Shop,,\"pin: 1\",https://a.example.com,,me,me@example.com,p\n,,login,Mail,,,,,me,,q\n")
        assertEquals(listOf("Custom Fields", "email"), file.lost)
        assertEquals(emptyList(), read("name,url,password,guid\nShop,http://sn,p,1\n").lost)
        assertEquals(listOf("Mail"), file.without(file.lines.take(1)).lines.map { it.title })
    }

    @Test
    fun anAppIsNamedInOneWay() {
        val hash = "A".repeat(85) + "Q"
        val app = "android://$hash@com.example.shop"
        val line = one("name,url,username,password\n,android://$hash==@com.example.shop/,me,made-up-1\n")
        assertEquals(listOf(app) to emptyList(), line.apps to line.sites)
        assertEquals("com.example.shop", line.title)
        assertEquals(app, appIn(app))
        assertNull(appIn("android://com.example.shop"))
        assertNull(appIn("android://$hash@com.example.shop/x"))
        assertNull(appIn("android://$hash@shop"))
    }

    @Test
    fun aCodeThatCannotBeMadeIsSaid() {
        val line = one("name,password,totp\nShop,made-up-1,steam://MADEUP\n")
        assertTrue(line.badCode)
        assertNull(line.code)
        assertEquals(setOf(SecretKind.Password), line.draft().secrets.keys)
        assertFalse("made-up-1" in line.toString())
    }

    @Test
    fun whatTheVaultHasIsFoundByPlaceAndAccount() {
        fun entry(account: String, sites: List<String>, title: String = "x") = VaultEntry("i", listOf(VaultSide("v", "k", 0, VaultText(title, account, sites), emptyMap())), false, null, emptyList(), false)
        val line = CsvLine("Shop", "Me@example.com", listOf("https://shop.example.com/login"), password = "made-up-1")
        assertTrue(line in VaultHeld(listOf(entry("me@example.com", listOf("https://SHOP.example.com")))))
        assertFalse(line in VaultHeld(listOf(entry("you@example.com", listOf("https://shop.example.com")))))
        assertFalse(line in VaultHeld(listOf(entry("me@example.com", listOf("https://www.shop.example.com")))))
        assertTrue(CsvLine("shop", "me", password = "p") in VaultHeld(listOf(entry("me", emptyList(), "Shop"))))
        assertFalse(CsvLine("shop", "me", password = "p") in VaultHeld(listOf(entry("me", listOf("https://shop.example.com"), "Shop"))))
    }

    @Test
    fun theHostOfAnAddress() {
        assertEquals("shop.example.com", hostIn("https://me:x@Shop.Example.com:8443/a?b#c"))
        assertEquals("shop.example.com", hostIn("http://shop.example.com"))
        assertNull(hostIn("shop.example.com"))
        assertNull(hostIn("https://shop.example.com\\@evil.example.com"))
    }
}
