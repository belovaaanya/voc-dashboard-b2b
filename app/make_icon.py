"""Иконка приложения: три стеклянные пластины, передняя — реплика с хвостиком (VOC — голос клиента).

Результат лежит в git (`app/icon.png`, `icon.icns`, `icon.ico`), сборке Pillow не нужен.
Перерисовать: `pip install pillow && python3 app/make_icon.py`.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).parent
SCALE = 2
SIZE = 1024 * SCALE
# Сетка значка macOS: плитка 824 из 1024, остальное — поле под тень системы.
TILE = (100 * SCALE, 100 * SCALE, 924 * SCALE, 924 * SCALE)
TILE_RADIUS = 186 * SCALE


def blank(mode="RGBA", color=(0, 0, 0, 0)) -> Image.Image:
    return Image.new(mode, (SIZE, SIZE), color)


def rounded(box, radius, tail=None) -> Image.Image:
    """Маска скруглённой пластины; `tail` — многоугольник хвостика реплики."""
    mask = blank("L", 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle(box, radius=radius, fill=255)
    if tail:
        draw.polygon(tail, fill=255)
    return mask


def scaled_mask(mask: Image.Image, opacity: float) -> Image.Image:
    return mask.point(lambda value: int(value * opacity))


def vertical(top, bottom) -> Image.Image:
    strip = Image.new("RGBA", (1, SIZE))
    for y in range(SIZE):
        t = y / (SIZE - 1)
        strip.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return strip.resize((SIZE, SIZE))


def horizontal(left, right) -> Image.Image:
    strip = Image.new("RGBA", (SIZE, 1))
    for x in range(SIZE):
        t = x / (SIZE - 1)
        strip.putpixel((x, 0), tuple(round(a + (b - a) * t) for a, b in zip(left, right)))
    return strip.resize((SIZE, SIZE))


def rim(mask: Image.Image, width: int, blur: float) -> Image.Image:
    """Кромка стекла: внутренняя полоса вдоль края маски."""
    inner = mask.filter(ImageFilter.MinFilter(width * 2 + 1 if width < 6 else 13))
    for _ in range(max(0, width // 6 - 1)):
        inner = inner.filter(ImageFilter.MinFilter(13))
    edge = ImageChops.subtract(mask, inner)
    return edge.filter(ImageFilter.GaussianBlur(blur)) if blur else edge


def paint(image: Image.Image, fill: Image.Image, mask: Image.Image) -> None:
    image.alpha_composite(Image.composite(fill, blank(), mask))


def glow(image: Image.Image, center, radius, color, blur) -> None:
    layer = blank()
    x, y = center
    ImageDraw.Draw(layer).ellipse((x - radius, y - radius, x + radius, y + radius), fill=color)
    image.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))


def draw() -> Image.Image:
    s = SCALE
    icon = blank()

    # Плитка: чёрное стекло с мягким светом сверху и тонкой кромкой
    tile = rounded(TILE, TILE_RADIUS)
    scene = vertical((30, 31, 34, 255), (8, 8, 10, 255))
    glow(scene, (512 * s, 250 * s), 330 * s, (255, 255, 255, 18), 150 * s)

    # Задние пластины: чем ближе к передней, тем светлее
    back = rounded((262 * s, 412 * s, 412 * s, 628 * s), 60 * s)
    paint(scene, horizontal((88, 89, 94, 255), (150, 151, 156, 255)), back)
    middle = rounded((324 * s, 356 * s, 492 * s, 680 * s), 70 * s)
    shade = blank()
    ImageDraw.Draw(shade).rounded_rectangle((326 * s, 372 * s, 500 * s, 690 * s), radius=74 * s, fill=(0, 0, 0, 110))
    scene.alpha_composite(shade.filter(ImageFilter.GaussianBlur(18 * s)))
    paint(scene, horizontal((168, 169, 173, 255), (232, 232, 234, 255)), middle)

    # Передняя пластина — реплика из матового стекла
    box = (408 * s, 262 * s, 772 * s, 690 * s)
    tail = [(458 * s, 650 * s), (458 * s, 782 * s), (590 * s, 680 * s)]
    front = rounded(box, 92 * s, tail).filter(ImageFilter.GaussianBlur(1.2 * s))

    shadow = blank()
    shadow.paste((0, 0, 0, 170), (0, 0), front)
    scene.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(30 * s)))

    # За стеклом — размытое светлое пятно: то, что просвечивает сквозь мат
    frost = vertical((36, 36, 40, 255), (16, 16, 19, 255))
    glow(frost, (452 * s, 480 * s), 158 * s, (246, 246, 248, 255), 58 * s)
    glow(frost, (780 * s, 620 * s), 88 * s, (232, 162, 92, 170), 44 * s)
    glow(frost, (500 * s, 742 * s), 62 * s, (224, 150, 84, 110), 36 * s)
    paint(scene, frost, front)

    # Кромка: яркая сверху и слева, гаснет к низу
    bright = blank()
    bright.paste((255, 255, 255, 255), (0, 0), rim(front, 4, 1.0 * s))
    fade = vertical((255, 255, 255, 255), (255, 255, 255, 96)).getchannel("R")
    scene.alpha_composite(Image.composite(bright, blank(), fade))
    bloom = blank()
    bloom.paste((255, 255, 255, 120), (0, 0), rim(front, 6, 5 * s))
    scene.alpha_composite(Image.composite(bloom, blank(), fade))

    paint(icon, scene, tile)
    edge = blank()
    edge.paste((255, 255, 255, 96), (0, 0), rim(tile, 3, 0.6 * s))
    icon.alpha_composite(edge)
    return icon.resize((1024, 1024), Image.LANCZOS)


def main() -> None:
    icon = draw()
    icon.save(HERE / "icon.png", optimize=True)
    icon.save(HERE / "icon.icns", format="ICNS")
    icon.save(HERE / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


if __name__ == "__main__":
    main()
