/**
 * Frame differencing in the central region of a small copy of the video. Returns the mean absolute change
 * in brightness (0 to 255) since the previous sample; a ball's delivery stride makes a burst.
 */
export const MOTION_REGION = { x0: 0.25, x1: 0.75, y0: 0.15, y1: 0.85 };

export class MotionMeter {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private prev: Float32Array | null = null;

  constructor(
    private readonly w = 80,
    private readonly h = 45
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  sample(video: HTMLVideoElement): number | null {
    if (!this.ctx || video.readyState < 2) return null;
    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const x0 = Math.floor(this.w * MOTION_REGION.x0);
    const y0 = Math.floor(this.h * MOTION_REGION.y0);
    const rw = Math.floor(this.w * (MOTION_REGION.x1 - MOTION_REGION.x0));
    const rh = Math.floor(this.h * (MOTION_REGION.y1 - MOTION_REGION.y0));
    const px = this.ctx.getImageData(x0, y0, rw, rh).data;
    const lum = new Float32Array(rw * rh);
    for (let i = 0; i < lum.length; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const prev = this.prev;
    this.prev = lum;
    if (!prev || prev.length !== lum.length) return null;
    let sum = 0;
    for (let i = 0; i < lum.length; i++) sum += Math.abs(lum[i] - prev[i]);
    return sum / lum.length;
  }

  reset(): void {
    this.prev = null;
  }
}
