r"""Generate the looping bluetube Modhub banner.

Run from the repository root with: python tools\make_modhub_banner.py
Requires Pillow (python -m pip install Pillow).
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps


ROOT = Path(__file__).resolve().parents[1]
SCREENSHOTS = ROOT / "mods-screenshots"
APP_SCREENSHOT = ROOT / "docs" / "screenshots" / "home.webp"
ICON = ROOT / "icon-1024.png"
OUTPUT = ROOT / "docs"

WIDTH, HEIGHT = 1440, 810
FPS = 20
DURATION_MS = 4500
FRAME_COUNT = FPS * DURATION_MS // 1000
CARD_SIZE = 166
CARD_GAP = 18
CARD_PITCH = CARD_SIZE + CARD_GAP
CARDS_PER_COLUMN = 8
COLUMN_X = (18, 204, 390)
SCROLL_DIRECTION = (-1, 1, -1)
SCROLL_ROWS = CARDS_PER_COLUMN + math.ceil(HEIGHT / CARD_PITCH) + 2

COLUMN_SCREENSHOTS = (
    (
        "theme_frost",
        "theme_emerald",
        "theme_sunset",
        "theme_matrix",
        "theme_violet",
        "theme_rose",
        "theme_dracula",
        "theme_synthwave",
    ),
    (
        "viz_prism",
        "viz_radial",
        "viz_wave",
        "viz_dino",
        "viz_eq",
        "viz_segments",
        "viz_reflect",
        "viz_synthwave",
    ),
    (
        "qtheme_tiles",
        "qtheme_wide",
        "qtheme_compact",
        "qtheme_synthwave",
        "ptheme_split",
        "ptheme_glacier",
        "wtheme_aurora",
        "wtheme_paper",
    ),
)
CROP_CENTERS = (
    (0.5, 0.5),
    (0.28, 0.42),
    (0.72, 0.58),
    (0.42, 0.28),
    (0.58, 0.72),
    (0.34, 0.64),
    (0.66, 0.36),
    (0.46, 0.54),
)


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        (Path("C:/Windows/Fonts/segoeuib.ttf"), Path("C:/Windows/Fonts/arialbd.ttf"))
        if bold
        else (Path("C:/Windows/Fonts/segoeui.ttf"), Path("C:/Windows/Fonts/arial.ttf"))
    )
    for path in candidates:
        if path.is_file():
            return ImageFont.truetype(str(path), size)
    return ImageFont.truetype("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf", size)


def require_screenshot(name: str) -> Path:
    path = SCREENSHOTS / f"{name}.png"
    if "bmw" in path.name.casefold():
        raise ValueError(f"BMW screenshots are not allowed: {path.name}")
    if not path.is_file():
        raise FileNotFoundError(f"Required mod screenshot is missing: {path}")
    return path


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, fill=255)
    return mask


def make_card(name: str, index: int) -> Image.Image:
    source = Image.open(require_screenshot(name)).convert("RGB")
    crop = ImageOps.fit(
        source,
        (CARD_SIZE, CARD_SIZE),
        method=Image.Resampling.LANCZOS,
        centering=CROP_CENTERS[index % len(CROP_CENTERS)],
    )
    card = Image.new("RGBA", (CARD_SIZE + 8, CARD_SIZE + 8), (0, 0, 0, 0))
    card.paste((14, 25, 48, 255), (0, 0, CARD_SIZE + 8, CARD_SIZE + 8))
    card.paste(crop, (4, 4), rounded_mask((CARD_SIZE, CARD_SIZE), 13))
    ImageDraw.Draw(card).rounded_rectangle(
        (0, 0, CARD_SIZE + 7, CARD_SIZE + 7),
        radius=16,
        outline=(104, 161, 226, 112),
        width=2,
    )
    return card


def make_background() -> Image.Image:
    image = Image.new("RGB", (WIDTH, HEIGHT))
    pixels = image.load()
    top = (5, 10, 25)
    bottom = (9, 20, 42)
    for y in range(HEIGHT):
        blend = y / (HEIGHT - 1)
        color = tuple(round(a * (1 - blend) + b * blend) for a, b in zip(top, bottom))
        for x in range(WIDTH):
            pixels[x, y] = color

    glow = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw = ImageDraw.Draw(glow)
    draw.ellipse((300, 160, 1040, 900), fill=(20, 95, 188, 50))
    draw.ellipse((1000, 120, 1510, 750), fill=(72, 58, 190, 32))
    glow = glow.filter(ImageFilter.GaussianBlur(130))
    image = Image.alpha_composite(image.convert("RGBA"), glow)

    # Subtle, static grain makes the large dark areas feel less flat.
    grain = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grain)
    for i in range(340):
        x = (i * 197 + 31) % WIDTH
        y = (i * 313 + 17) % HEIGHT
        gd.point((x, y), fill=(160, 195, 255, 18))
    return Image.alpha_composite(image, grain)


def draw_columns(frame: Image.Image, cards: tuple[tuple[Image.Image, ...], ...], frame_number: int) -> None:
    for column, items in enumerate(cards):
        progress = (frame_number / FRAME_COUNT) * CARDS_PER_COLUMN * CARD_PITCH
        shift = SCROLL_DIRECTION[column] * progress
        origin_y = -105
        for row in range(-SCROLL_ROWS, SCROLL_ROWS + 1):
            y = round(origin_y + row * CARD_PITCH + shift)
            if y > HEIGHT or y + CARD_SIZE + 8 < 0:
                continue
            x = COLUMN_X[column]
            frame.alpha_composite(items[row % len(items)], (x, y))

    # Keep the gallery subdued where it approaches the central app window.
    fade = Image.new("L", (WIDTH, HEIGHT), 0)
    fp = fade.load()
    for x in range(570):
        alpha = 255 if x < 475 else round(255 * (570 - x) / 95)
        for y in range(HEIGHT):
            fp[x, y] = alpha
    frame.putalpha(ImageChops.multiply(frame.getchannel("A"), fade))


def make_window_layers() -> tuple[Image.Image, Image.Image]:
    screenshot = Image.open(APP_SCREENSHOT).convert("RGB")
    width, height = 560, 316
    screen = ImageOps.fit(screenshot, (width, height), method=Image.Resampling.LANCZOS)
    screen_rgba = screen.convert("RGBA")
    screen_rgba.putalpha(rounded_mask((width, height), 16))

    shadow = Image.new("RGBA", (width + 54, height + 54), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (22, 18, width + 32, height + 32), radius=24, fill=(0, 0, 0, 158)
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(20))

    window = Image.new("RGBA", (width + 8, height + 8), (0, 0, 0, 0))
    window.paste((13, 24, 43, 255), (0, 0, width + 8, height + 8))
    window.alpha_composite(screen_rgba, (4, 4))
    ImageDraw.Draw(window).rounded_rectangle(
        (0, 0, width + 7, height + 7),
        radius=20,
        outline=(135, 184, 255, 200),
        width=2,
    )
    return shadow, window


def draw_text_centered(
    draw: ImageDraw.ImageDraw,
    text: str,
    y: int,
    font: ImageFont.ImageFont,
    fill: tuple[int, int, int, int],
    center_x: int,
) -> None:
    box = draw.textbbox((0, 0), text, font=font)
    draw.text((center_x - (box[2] - box[0]) // 2, y), text, font=font, fill=fill)


def make_frame(
    frame_number: int,
    background: Image.Image,
    cards: tuple[tuple[Image.Image, ...], ...],
    window_shadow: Image.Image,
    window: Image.Image,
    logo: Image.Image,
    fonts: dict[str, ImageFont.ImageFont],
) -> Image.Image:
    frame = background.copy()

    # The gallery is composited on its own layer so the feathered edge never
    # dims the floating app window or the copy.
    gallery = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
    draw_columns(gallery, cards, frame_number)
    frame.alpha_composite(gallery)

    time = 2 * math.pi * frame_number / FRAME_COUNT
    window_y = round(246 + 6 * math.sin(time))
    window_x = 474
    frame.alpha_composite(window_shadow, (window_x - 27, window_y - 27))
    frame.alpha_composite(window, (window_x, window_y))

    draw = ImageDraw.Draw(frame)
    draw.text(
        (window_x + 2, 183),
        "Twoja muzyka. Twoje niebo.",
        font=fonts["headline"],
        fill=(244, 248, 255, 255),
        stroke_width=1,
        stroke_fill=(244, 248, 255, 255),
    )
    draw.rounded_rectangle((window_x + 2, 227, window_x + 54, 231), radius=2, fill=(71, 171, 255, 220))
    draw.text(
        (window_x + 1, 583),
        "YouTube Music na desktopie · własny styl · open source",
        font=fonts["subtitle"],
        fill=(171, 194, 225, 255),
    )

    # A gentle scale pulse gives the icon a continuous breathing motion.
    scale = 1.0 + 0.025 * math.sin(time)
    logo_size = round(112 * scale)
    icon = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
    logo_center_x, logo_center_y = 1238, 342
    frame.alpha_composite(icon, (logo_center_x - logo_size // 2, logo_center_y - logo_size // 2))
    draw = ImageDraw.Draw(frame)
    draw_text_centered(draw, "bluetube", 421, fonts["brand"], (242, 247, 255, 255), logo_center_x)
    draw_text_centered(draw, "open source", 478, fonts["open_source"], (135, 177, 231, 255), logo_center_x)

    # Small stars drift subtly behind the layout, with all positions periodic.
    stars = ImageDraw.Draw(frame)
    for i in range(36):
        x = (i * 239 + 97 + round(5 * math.sin(time + i))) % WIDTH
        y = (i * 173 + 61 + round(4 * math.cos(time + i * 0.7))) % HEIGHT
        radius = 1 if i % 4 else 2
        stars.ellipse((x - radius, y - radius, x + radius, y + radius), fill=(144, 186, 239, 75))
    return frame.convert("RGB")


def main() -> None:
    if not APP_SCREENSHOT.is_file():
        raise FileNotFoundError(f"Required app home screenshot is missing: {APP_SCREENSHOT}")
    if not ICON.is_file():
        raise FileNotFoundError(f"Required bluetube icon is missing: {ICON}")

    cards = tuple(
        tuple(make_card(name, i + column * 3) for i, name in enumerate(names))
        for column, names in enumerate(COLUMN_SCREENSHOTS)
    )
    background = make_background()
    window_shadow, window = make_window_layers()
    icon_source = Image.open(ICON).convert("RGBA")
    logo = ImageOps.fit(icon_source, (160, 160), method=Image.Resampling.LANCZOS)
    fonts = {
        "headline": load_font(33, bold=True),
        "subtitle": load_font(22),
        "brand": load_font(46, bold=True),
        "open_source": load_font(24),
    }

    frames = [
        make_frame(i, background, cards, window_shadow, window, logo, fonts)
        for i in range(FRAME_COUNT)
    ]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    webp_path = OUTPUT / "modhub-banner.webp"
    preview_path = OUTPUT / "modhub-banner-preview.webp"
    gif_path = OUTPUT / "modhub-banner.gif"

    frames[0].save(
        webp_path,
        format="WEBP",
        save_all=True,
        append_images=frames[1:],
        duration=DURATION_MS // FRAME_COUNT,
        loop=0,
        quality=70,
        method=6,
        minimize_size=True,
    )

    preview_frames = [frame.resize((720, 405), Image.Resampling.LANCZOS) for frame in frames]
    preview_frames[0].save(
        preview_path,
        format="WEBP",
        save_all=True,
        append_images=preview_frames[1:],
        duration=DURATION_MS // FRAME_COUNT,
        loop=0,
        quality=66,
        method=6,
        minimize_size=True,
    )

    gif_size = (640, 360)
    palette_samples = Image.new("RGB", (gif_size[0] * 3, gif_size[1] * 3))
    for i, frame in enumerate(frames[::10]):
        sample = frame.resize(gif_size, Image.Resampling.LANCZOS)
        palette_samples.paste(sample, ((i % 3) * gif_size[0], (i // 3) * gif_size[1]))
    gif_palette = palette_samples.quantize(colors=96, method=Image.Quantize.MEDIANCUT)
    gif_frames = [
        frame.resize(gif_size, Image.Resampling.LANCZOS).quantize(
            palette=gif_palette, dither=Image.Dither.NONE
        )
        for frame in frames
    ]
    gif_frames[0].save(
        gif_path,
        format="GIF",
        save_all=True,
        append_images=gif_frames[1:],
        duration=DURATION_MS // FRAME_COUNT,
        loop=0,
        optimize=True,
        disposal=2,
    )

    for path in (webp_path, preview_path, gif_path):
        print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    main()
