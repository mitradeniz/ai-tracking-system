package com.aitrackingsystem.shared

import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.zip.CRC32
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Pictures as a phone writes them, with where they were taken. */
object Photos {
    private const val CAMERA = "Example Camera 7"

    private fun picture() = BufferedImage(48, 32, BufferedImage.TYPE_INT_RGB).also { i ->
        for (x in 0 until 48) for (y in 0 until 32) i.setRGB(x, y, Color(x * 5, y * 7, 120).rgb)
    }

    /** TIFF, as Exif has it: the camera, and 41° 0' 30" N. */
    private val exif: ByteArray = ByteBuffer.allocate(8 + 2 + 2 * 12 + 4 + 18 + 2 + 2 * 12 + 4 + 24).apply {
        put("MM".toByteArray()).putShort(42).putInt(8)
        putShort(2)
        putShort(0x0110).putShort(2).putInt(CAMERA.length + 1).putInt(38)
        putShort(0x8825.toShort()).putShort(4).putInt(1).putInt(56)
        putInt(0)
        put(CAMERA.toByteArray()).put(0).put(0)
        putShort(2)
        putShort(1).putShort(2).putInt(2).put("N".toByteArray()).put(ByteArray(3))
        putShort(2).putShort(5).putInt(3).putInt(86)
        putInt(0)
        for (n in listOf(41, 0, 30)) putInt(n).putInt(1)
    }.array()

    fun segment(marker: Int, body: ByteArray) = byteArrayOf(0xff.toByte(), marker.toByte(), ((body.size + 2) shr 8).toByte(), (body.size + 2).toByte()) + body

    fun jpeg(progressive: Boolean = false): ByteArray {
        val out = ByteArrayOutputStream()
        val w = ImageIO.getImageWritersByFormatName("jpeg").next()
        w.output = ImageIO.createImageOutputStream(out)
        w.write(null, IIOImage(picture(), null, null), w.defaultWriteParam.apply { if (progressive) progressiveMode = ImageWriteParam.MODE_DEFAULT })
        (w.output as javax.imageio.stream.ImageOutputStream).flush()
        return out.toByteArray()
    }

    /** What stands in a phone's photo: Exif, XMP, a maker's own part, a comment; and a second picture behind the first. */
    fun withPlace(progressive: Boolean = false): ByteArray {
        val plain = jpeg(progressive)
        val about = segment(0xe1, "Exif\u0000\u0000".toByteArray() + exif) +
            segment(0xe1, "http://ns.adobe.com/xap/1.0/\u0000<x:xmpmeta exif:GPSLatitude=\"41,0.5N\"/>".toByteArray()) +
            segment(0xe2, "MPF\u0000 GPS".toByteArray()) + segment(0xed, "Photoshop 3.0\u0000 $CAMERA".toByteArray()) + segment(0xfe, "taken at home, GPS".toByteArray())
        return plain.copyOf(2) + about + plain.drop(2) + plain.copyOf(2) + about + plain.drop(2)
    }

    fun chunk(name: String, body: ByteArray): ByteArray {
        val named = name.toByteArray() + body
        return ByteBuffer.allocate(8 + named.size).putInt(body.size).put(named).putInt(CRC32().apply { update(named) }.value.toInt()).array()
    }

    fun png(): ByteArray = ByteArrayOutputStream().also { ImageIO.write(picture(), "png", it) }.toByteArray()

    fun pngWithPlace(): ByteArray {
        val plain = png()
        // After the signature and IHDR.
        return plain.copyOf(33) + chunk("eXIf", exif) + chunk("tEXt", "Comment\u0000GPS 41 N".toByteArray()) + chunk("iTXt", "XML:com.adobe.xmp GPS".toByteArray()) + chunk("tIME", ByteArray(7)) + plain.drop(33) + "GPS".toByteArray()
    }

    /** Whether anything in it says where, with what or that anything was written about it. */
    fun tellsPlace(b: ByteArray): Boolean {
        val t = b.toString(Charsets.ISO_8859_1)
        return listOf("Exif\u0000", "eXIf", "GPS", "xmp", "MPF", "tEXt", "tIME", CAMERA, exif.toString(Charsets.ISO_8859_1)).any { it in t }
    }

    fun samePixels(a: ByteArray, b: ByteArray): Boolean {
        val (x, y) = listOf(a, b).map { ImageIO.read(ByteArrayInputStream(it)) }
        return x.width == y.width && x.height == y.height && (0 until x.width).all { i -> (0 until x.height).all { j -> x.getRGB(i, j) == y.getRGB(i, j) } }
    }
}

class PicturesTest {
    @Test
    fun aPhotoLosesWhereItWasTakenAndNothingElse() {
        for ((name, photo) in mapOf("jpeg" to Photos.withPlace(), "progressive" to Photos.withPlace(progressive = true), "png" to Photos.pngWithPlace())) {
            assertTrue(Photos.tellsPlace(photo), name)
            val clean = assertNotNull(onlyThePicture(photo), name)
            assertEquals(false, Photos.tellsPlace(clean), name)
            assertTrue(Photos.samePixels(photo, clean), name)
            assertTrue(clean.contentEquals(onlyThePicture(clean)), "$name: clean stays as it is")
        }
    }

    @Test
    fun aPictureWithNothingWrittenAboutItStaysAsItIs() {
        for (p in listOf(Photos.jpeg(), Photos.jpeg(progressive = true), Photos.png())) assertTrue(p.contentEquals(onlyThePicture(p)))
    }

    @Test
    fun theColoursKeepTheirProfile() {
        val plain = Photos.jpeg()
        val profile = Photos.segment(0xe2, "ICC_PROFILE\u0000\u0001\u0001colours".toByteArray())
        val photo = plain.copyOf(2) + profile + plain.drop(2)
        assertTrue(photo.contentEquals(onlyThePicture(photo)))
    }

    @Test
    fun whatIsNotAWholePictureIsNotSent() {
        val jpeg = Photos.jpeg()
        val png = Photos.png()
        for (b in listOf(ByteArray(0), byteArrayOf(-1, -40), jpeg.copyOf(jpeg.size - 2), jpeg.copyOf(30), png.copyOf(png.size - 12), png.copyOf(20), "GIF89a.............".toByteArray(), "....ftypheic........".toByteArray())) assertNull(onlyThePicture(b))
    }
}
