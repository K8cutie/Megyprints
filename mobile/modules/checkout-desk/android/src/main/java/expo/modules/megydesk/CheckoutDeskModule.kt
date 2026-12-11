package expo.modules.megydesk

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors

class CheckoutDeskModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MegyCheckoutDesk")
    View(CheckoutDeskView::class) {}
  }
}

private data class Pose(val resource: Int, val frames: Int = 23, val fps: Int = 10)
private data class Sheet(val pose: Pose, val bitmap: Bitmap)

private val typing = Pose(R.drawable.desk_typing, 12, 3)
private val entrance = Pose(R.drawable.desk_entrance, 48, 9)
private val reactions = listOf(
  R.drawable.desk_note, R.drawable.desk_coffee, R.drawable.desk_thinking,
  R.drawable.desk_flustered, R.drawable.desk_selfie, R.drawable.desk_knock,
  R.drawable.desk_wipe
).map { Pose(it) }

// The wait screen only holds the desk and the current and upcoming gestures.
// Decode off the UI thread. No media player or per-frame React updates.
class CheckoutDeskView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private companion object {
    val decoder = Executors.newSingleThreadExecutor { task ->
      Thread({ android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND); task.run() }, "MEGY desk artwork")
    }
  }

  private val ui = Handler(Looper.getMainLooper())
  private val redraw = Runnable { invalidate() }
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
  private val source = Rect()
  private val destination = Rect()
  private var generation = 0
  private var desk: Sheet? = null
  private var current: Sheet? = null
  private var upcoming: Sheet? = null
  private var next = 0
  private var entrancePlayed = false
  private var queuedTap = false
  private var firstDraw = true
  private var started = 0L

  init {
    setWillNotDraw(false)
    isClickable = true
    isFocusable = true
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!entrancePlayed) {
      load(entrance) {
        if (current == null && !queuedTap && !entrancePlayed) {
          entrancePlayed = true
          show(it)
        }
      }
    }
    prepareNext()
    load(typing) {
      desk = it
      if (current == null) show(it)
    }
  }

  override fun onDetachedFromWindow() {
    generation++
    ui.removeCallbacks(redraw)
    desk = null
    current = null
    upcoming = null
    queuedTap = false
    super.onDetachedFromWindow()
  }

  private fun load(pose: Pose, ready: (Sheet) -> Unit) {
    val ticket = generation
    decoder.execute {
      val bitmap = BitmapFactory.decodeResource(resources, pose.resource) ?: return@execute
      bitmap.prepareToDraw()
      ui.post {
        if (ticket == generation && isAttachedToWindow) ready(Sheet(pose, bitmap))
      }
    }
  }

  private fun prepareNext() {
    load(reactions[next]) {
      upcoming = it
      if (queuedTap && isDeskActive()) react()
    }
  }

  override fun performClick(): Boolean {
    super.performClick()
    if (isDeskActive()) react()
    return true
  }

  private fun react() {
    entrancePlayed = true
    val gesture = upcoming
    if (gesture == null) {
      queuedTap = true
      return
    }
    queuedTap = false
    upcoming = null
    next = (next + 1) % reactions.size
    show(gesture)
    prepareNext()
  }

  private fun show(sheet: Sheet) {
    current = sheet
    firstDraw = true
    ui.removeCallbacks(redraw)
    invalidate()
  }

  private fun isDeskActive() = isAttachedToWindow && isShown && windowVisibility == View.VISIBLE && hasWindowFocus()

  override fun onWindowFocusChanged(focused: Boolean) {
    super.onWindowFocusChanged(focused)
    if (focused) {
      if (queuedTap && upcoming != null && isDeskActive()) react()
      invalidate()
    } else ui.removeCallbacks(redraw)
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility == View.VISIBLE) invalidate() else ui.removeCallbacks(redraw)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    destination.set(0, 0, w, h)
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val now = SystemClock.uptimeMillis()
    if (current?.pose != typing && !firstDraw) {
      val active = current?.pose ?: return
      val idle = desk
      if (idle != null && (now - started) * active.fps >= active.frames * 1000L) {
        current = idle
        firstDraw = true
      }
    }
    val sheet = current ?: return
    val pose = sheet.pose
    if (firstDraw) started = now
    val elapsed = now - started
    val tick = elapsed * pose.fps / 1000
    val frame = if (pose == typing) (tick % pose.frames).toInt() else tick.toInt().coerceAtMost(pose.frames - 1)
    val w = sheet.bitmap.width / 4
    val h = sheet.bitmap.height / ((pose.frames + 3) / 4)
    val left = frame % 4 * w
    val top = frame / 4 * h
    source.set(left, top, left + w, top + h)
    canvas.drawBitmap(sheet.bitmap, source, destination, paint)
    firstDraw = false
    ui.removeCallbacks(redraw)
    if (isDeskActive()) {
      val nextFrameAt = started + ((tick + 1) * 1000 + pose.fps - 1) / pose.fps
      ui.postAtTime(redraw, nextFrameAt)
    }
  }
}
