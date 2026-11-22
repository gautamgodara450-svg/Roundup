package com.roundup.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream

/**
 * Keeps avatar editing on-device. Only the final 1080px square is uploaded,
 * so a full gallery image never has to be sent to Appwrite just to make an
 * avatar crop.
 */
class AvatarEditorModule(private val appContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(appContext) {

  override fun getName() = "AvatarEditor"

  private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.setRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.setRotate(-90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
      else -> return bitmap
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
  }

  @ReactMethod
  fun crop(
    uriString: String,
    offsetX: Double,
    offsetY: Double,
    options: ReadableMap,
    promise: Promise,
  ) {
    var source: Bitmap? = null
    var cropped: Bitmap? = null
    var scaled: Bitmap? = null
    var output: Bitmap? = null
    try {
      val uri = Uri.parse(uriString)
      val orientation = appContext.contentResolver.openInputStream(uri).use { input ->
        if (input == null) ExifInterface.ORIENTATION_UNDEFINED
        else ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED)
      }
      val decoded = appContext.contentResolver.openInputStream(uri).use { input ->
        if (input == null) throw IllegalArgumentException("Could not read the selected photo.")
        BitmapFactory.decodeStream(input) ?: throw IllegalArgumentException("Could not decode the selected photo.")
      }

      // Normalize before cropping. Applying EXIF after a square crop caused
      // portrait photos to be saved sideways on the Edit Profile screen.
      val exifSwapsDimensions = orientation == ExifInterface.ORIENTATION_ROTATE_90 ||
        orientation == ExifInterface.ORIENTATION_ROTATE_270 ||
        orientation == ExifInterface.ORIENTATION_TRANSPOSE ||
        orientation == ExifInterface.ORIENTATION_TRANSVERSE
      val previewWidth = if (options.hasKey("previewWidth")) options.getDouble("previewWidth") else 0.0
      val previewHeight = if (options.hasKey("previewHeight")) options.getDouble("previewHeight") else 0.0
      val rawIsLandscape = decoded.width > decoded.height
      val previewIsLandscape = previewWidth > previewHeight
      val shouldNormalize = exifSwapsDimensions && previewWidth > 0 && previewHeight > 0 &&
        rawIsLandscape != previewIsLandscape
      source = if (shouldNormalize) {
        val normalized = applyExifOrientation(decoded, orientation)
        if (normalized !== decoded && !decoded.isRecycled) decoded.recycle()
        normalized
      } else {
        decoded
      }

      val requestedSize = if (options.hasKey("cropSize")) options.getDouble("cropSize").toInt().coerceAtLeast(1) else 1
      val safeSize = requestedSize.coerceAtMost(minOf(source.width, source.height))
      val safeX = offsetX.toInt().coerceIn(0, source.width - safeSize)
      val safeY = offsetY.toInt().coerceIn(0, source.height - safeSize)
      val crop = Bitmap.createBitmap(source, safeX, safeY, safeSize, safeSize)
      cropped = crop
      val resized = if (safeSize == 1080) crop else Bitmap.createScaledBitmap(crop, 1080, 1080, true)
      scaled = resized
      output = resized

      val outputFile = File(appContext.cacheDir, "avatar-${System.currentTimeMillis()}.jpg")
      FileOutputStream(outputFile).use { stream ->
        if (!resized.compress(Bitmap.CompressFormat.JPEG, 94, stream)) {
          throw IllegalStateException("Could not save the edited photo.")
        }
      }
      promise.resolve(Uri.fromFile(outputFile).toString())
    } catch (error: Exception) {
      promise.reject("AVATAR_EDIT_FAILED", error.message ?: "Could not edit this photo.", error)
    } finally {
      if (output != null && output !== scaled && !output.isRecycled) output.recycle()
      if (scaled != null && scaled !== cropped && !scaled.isRecycled) scaled.recycle()
      if (cropped != null && !cropped.isRecycled) cropped.recycle()
      if (source != null && !source.isRecycled) source.recycle()
    }
  }

  /** Persists the vertical framing chosen in the post preview before upload. */
  @ReactMethod
  fun cropPostImage(
    uriString: String,
    focusY: Double,
    targetAspect: Double,
    previewWidth: Double,
    previewHeight: Double,
    promise: Promise,
  ) {
    cropPostBitmap(uriString, focusY, targetAspect, previewWidth, previewHeight, promise)
  }

  /** Exact rectangular crop selected by the composer's pinch/pan preview. */
  @ReactMethod
  fun cropFramedPostImage(uriString: String, options: ReadableMap, promise: Promise) {
    try {
      for (key in listOf("x", "y", "width", "height", "previewWidth", "previewHeight")) {
        require(options.hasKey(key) && options.getDouble(key).isFinite()) { "Invalid photo frame." }
      }
      require(options.getDouble("width") > 0 && options.getDouble("height") > 0) { "Invalid photo frame size." }
      cropPostBitmap(uriString, 0.5, options.getDouble("width") / options.getDouble("height"),
        options.getDouble("previewWidth"), options.getDouble("previewHeight"), promise, options)
    } catch (error: Exception) {
      promise.reject("POST_CROP_FAILED", error.message ?: "Could not crop this photo.", error)
    }
  }

  private fun cropPostBitmap(
    uriString: String,
    focusY: Double,
    targetAspect: Double,
    previewWidth: Double,
    previewHeight: Double,
    promise: Promise,
    frame: ReadableMap? = null,
  ) {
    var source: Bitmap? = null
    var cropped: Bitmap? = null
    var scaled: Bitmap? = null
    try {
      val uri = Uri.parse(uriString)
      val orientation = appContext.contentResolver.openInputStream(uri).use { input ->
        if (input == null) ExifInterface.ORIENTATION_UNDEFINED
        else ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED)
      }
      val decoded = appContext.contentResolver.openInputStream(uri).use { input ->
        if (input == null) throw IllegalArgumentException("Could not read the selected photo.")
        BitmapFactory.decodeStream(input) ?: throw IllegalArgumentException("Could not decode the selected photo.")
      }
      val exifSwapsDimensions = orientation == ExifInterface.ORIENTATION_ROTATE_90 ||
        orientation == ExifInterface.ORIENTATION_ROTATE_270 ||
        orientation == ExifInterface.ORIENTATION_TRANSPOSE ||
        orientation == ExifInterface.ORIENTATION_TRANSVERSE
      val shouldNormalize = exifSwapsDimensions && previewWidth > 0 && previewHeight > 0 &&
        (decoded.width > decoded.height) != (previewWidth > previewHeight)
      source = if (shouldNormalize) {
        val normalized = applyExifOrientation(decoded, orientation)
        if (normalized !== decoded && !decoded.isRecycled) decoded.recycle()
        normalized
      } else decoded

      val ratio = source.width.toDouble() / source.height
      val frameRatio = if (targetAspect.isFinite() && targetAspect > 0) targetAspect.coerceIn(0.8, 1.91)
        else ratio.coerceIn(0.8, 1.91)
      val cropWidth = if (frame != null) frame.getDouble("width").toInt().coerceIn(1, source.width)
        else minOf(source.width, (source.height * frameRatio).toInt().coerceAtLeast(1))
      val cropHeight = if (frame != null) frame.getDouble("height").toInt().coerceIn(1, source.height)
        else minOf(source.height, (source.width / frameRatio).toInt().coerceAtLeast(1))
      val offsetX = if (frame != null) frame.getDouble("x").toInt().coerceIn(0, source.width - cropWidth)
        else (source.width - cropWidth) / 2
      val offsetY = if (frame != null) frame.getDouble("y").toInt().coerceIn(0, source.height - cropHeight)
        else ((source.height - cropHeight) * focusY.coerceIn(0.0, 1.0)).toInt()
      cropped = Bitmap.createBitmap(source, offsetX, offsetY, cropWidth, cropHeight)
      val scale = minOf(1.0, 1440.0 / maxOf(cropWidth, cropHeight))
      val outputWidth = (cropWidth * scale).toInt().coerceAtLeast(1)
      val outputHeight = (cropHeight * scale).toInt().coerceAtLeast(1)
      scaled = if (scale < 1.0) Bitmap.createScaledBitmap(cropped, outputWidth, outputHeight, true) else cropped
      val outputFile = File(appContext.cacheDir, "roundup-post-${java.util.UUID.randomUUID()}.jpg")
      FileOutputStream(outputFile).use { stream ->
        if (!scaled.compress(Bitmap.CompressFormat.JPEG, 90, stream)) {
          throw IllegalStateException("Could not save the cropped photo.")
        }
      }
      promise.resolve(Uri.fromFile(outputFile).toString())
    } catch (error: Exception) {
      promise.reject("POST_CROP_FAILED", error.message ?: "Could not crop this photo.", error)
    } finally {
      if (scaled != null && scaled !== cropped && !scaled.isRecycled) scaled.recycle()
      if (cropped != null && !cropped.isRecycled) cropped.recycle()
      if (source != null && !source.isRecycled) source.recycle()
    }
  }
}
