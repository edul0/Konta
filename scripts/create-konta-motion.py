"""Render Konta's original seamless ambient film; no remote media required."""
from pathlib import Path
import math
import numpy as np
import imageio.v2 as imageio
from PIL import Image

output = Path(__file__).resolve().parents[1] / 'public' / 'media'
output.mkdir(exist_ok=True)
width, height, frames = 1280, 720, 144
y, x = np.mgrid[0:height, 0:width].astype(np.float32)
x = (x / width - .5) * 2
y = (y / height - .5) * 2
writer = imageio.get_writer(output / 'konta-flow.mp4', fps=24, codec='libx264', quality=7, macro_block_size=16, ffmpeg_params=['-movflags', '+faststart'])
for frame in range(frames):
    t = frame / frames * math.tau
    dx = x - .42 - .1 * math.cos(t)
    dy = y + .05 - .1 * math.sin(t)
    radius = np.sqrt(dx * dx + (dy * .8) ** 2)
    angle = np.arctan2(dy, dx)
    ribbon = np.exp(-((radius - .52 - .075 * np.sin(angle * 3 + t)) / .07) ** 2)
    inner = np.exp(-((radius - .31 - .06 * np.cos(angle * 2 - t)) / .055) ** 2)
    halo = np.exp(-radius * radius * 2.2)
    violet = np.exp(-((x + .2 + .22 * math.sin(t)) ** 2 + (y - .1) ** 2) * 3)
    color = np.zeros((height, width, 3), dtype=np.float32)
    color[:] = [9, 12, 27]
    color += halo[..., None] * np.array([19, 31, 49])
    color += violet[..., None] * np.array([49, 22, 85])
    color += ribbon[..., None] * np.array([63, 132, 123])
    color += inner[..., None] * np.array([56, 40, 106])
    shimmer = (np.sin(radius * 155 - 3 * t + angle * 2) + 1) * .5
    color += (shimmer * ribbon)[..., None] * np.array([15, 33, 25])
    rgb = np.uint8(np.clip(color, 0, 255))
    if frame == 0:
        Image.fromarray(rgb).save(output / 'konta-flow-poster.jpg', quality=88)
    writer.append_data(rgb)
writer.close()
print('Created Konta ambient loop and poster.')
