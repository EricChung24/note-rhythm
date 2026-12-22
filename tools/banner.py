# 畫頂部的像素風景橫幅（白天、夜晚），全部用程式畫，不用任何外部圖片。
# 小山上一座白色天文台，遠山、雲、海面；夜晚換成星星和月亮。
import base64, io, math, random
from PIL import Image

W, H = 240, 64

def hexc(h): h = h.lstrip('#'); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]

def sky(img, stops, horizon):
    # 由上往下的色帶，色帶交界用 4×4 抖色，像舊遊戲的天空
    for y in range(horizon):
        t = y / max(1, horizon - 1) * (len(stops) - 1)
        i = min(int(t), len(stops) - 2); f = t - i
        for x in range(W):
            c = stops[i + 1] if f * 16 > BAYER[y % 4][x % 4] + 0.5 else stops[i]
            img.putpixel((x, y), hexc(c))

def disc(img, cx, cy, r, col, ymax=H):
    for y in range(int(cy - r - 1), int(cy + r + 2)):
        for x in range(int(cx - r - 1), int(cx + r + 2)):
            if 0 <= x < W and 0 <= y < min(H, ymax) and (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                img.putpixel((x, y), hexc(col))

def cloud(img, x0, y0, w, rnd, light, shade):
    blobs = [(x0 + rnd.uniform(0, w), y0 + rnd.uniform(-2, 2), rnd.uniform(2.5, 5.5)) for _ in range(int(w / 3) + 2)]
    for bx, by, r in blobs: disc(img, bx, by + 1.5, r, shade)
    for bx, by, r in blobs: disc(img, bx, by, r * 0.92, light)

def ridge(img, base, amp, col, seed, rough=0.18, top_at=None):
    rnd = random.Random(seed); y = base; pts = []
    for x in range(W):
        y += rnd.uniform(-1, 1) * rough * amp
        y = max(base - amp, min(base + amp * 0.3, y))
        pts.append(y)
    for x, yy in enumerate(pts):
        for y2 in range(int(yy), H): img.putpixel((x, y2), hexc(col))

def hill(img, col, col2, dark):
    # 左邊的小山（緩坡），上面有松樹
    for x in range(0, 120):
        top = 36 + 0.0016 * (x - 38) ** 2 * 3.2
        if top >= 49: continue
        for y in range(int(top), H): img.putpixel((x, y), hexc(col if (x + y) % 7 else col2))
    rnd = random.Random(7)
    for x in list(range(4, 30, 5)) + list(range(56, 92, 6)):
        top = 36 + 0.0016 * (x - 38) ** 2 * 3.2 + 1
        h = rnd.randint(5, 9)
        for k in range(h):
            half = max(0, (k * 2) // 4)
            for dx in range(-half, half + 1):
                xx, yy = x + dx, int(top) - h + k
                if 0 <= xx < W and 0 <= yy < H: img.putpixel((xx, yy), hexc(dark))

def observatory(img, body, roof, slit, cx=40, base=36):
    for y in range(base - 5, base + 2):
        for x in range(cx - 6, cx + 7): img.putpixel((x, y), hexc(body))
    disc(img, cx, base - 6, 6.2, roof, ymax=base - 5)
    for y in range(base - 12, base - 6): img.putpixel((cx + 1, y), hexc(slit)); img.putpixel((cx + 2, y), hexc(slit))
    for x in range(cx - 4, cx - 1): img.putpixel((x, base - 2), hexc(slit))

def water(img, top, base, glint, rnd, n=70):
    for y in range(top, H):
        for x in range(W): img.putpixel((x, y), hexc(base))
    for _ in range(n):
        x = rnd.randrange(0, W - 6); y = rnd.randrange(top + 1, H); L = rnd.randint(2, 6)
        for k in range(L): img.putpixel((x + k, y), hexc(glint))

def day():
    img = Image.new('RGB', (W, H)); rnd = random.Random(369)
    sky(img, ['#4F7CC4', '#6F98D6', '#97B9E6', '#C3D8F1', '#E6EEF8'], 46)
    disc(img, 184, 13, 8.5, '#FFF1BE'); disc(img, 184, 13, 5.5, '#FFD45C')
    for x0, y0, w in [(8, 12, 34), (62, 6, 46), (118, 18, 30), (210, 8, 26), (150, 30, 40), (30, 28, 22)]:
        cloud(img, x0, y0, w, rnd, '#FFFFFF', '#D5E1F0')
    ridge(img, 42, 6, '#A9BCD8', 11, 0.25); ridge(img, 45, 3, '#8EA6C8', 12, 0.3)
    water(img, 48, '#86A9D6', '#C9DBF0', rnd)
    hill(img, '#5D8A63', '#557F5B', '#2F5A3E')
    observatory(img, '#F3F3F0', '#FFFFFF', '#3A4A6A')
    return img

def night():
    img = Image.new('RGB', (W, H)); rnd = random.Random(963)
    sky(img, ['#0B1028', '#131B3E', '#1D2955', '#2C3B6E', '#43548A'], 46)
    for _ in range(90):
        x, y = rnd.randrange(W), rnd.randrange(40); img.putpixel((x, y), hexc(rnd.choice(['#FFFFFF', '#C9D4FF', '#8FA0D8', '#FFE9B0'])))
    disc(img, 184, 13, 6.5, '#F4EFD6'); disc(img, 187, 11, 5.6, '#131B3E')
    for x0, y0, w in [(60, 10, 40), (140, 26, 34)]: cloud(img, x0, y0, w, rnd, '#2E3B6A', '#253160')
    ridge(img, 42, 6, '#26325C', 11, 0.25); ridge(img, 45, 3, '#1E2850', 12, 0.3)
    water(img, 48, '#141C3C', '#34457A', rnd)
    for k in range(6): img.putpixel((184 + rnd.randint(-2, 2), 50 + k * 2), hexc('#8C8A70'))
    hill(img, '#1A2440', '#18213B', '#0E152A')
    observatory(img, '#3B4568', '#56618A', '#FFD45C')
    return img

def b64(img):
    buf = io.BytesIO(); img.save(buf, 'PNG', optimize=True); return base64.b64encode(buf.getvalue()).decode()

if __name__ == '__main__':
    import sys
    d, n = day(), night()
    d.resize((W * 4, H * 4), Image.NEAREST).save('/tmp/nr-day.png'); n.resize((W * 4, H * 4), Image.NEAREST).save('/tmp/nr-night.png')
    src = open('styles.src.css', encoding='utf-8').read()
    out = src.replace('{{DAY}}', b64(d)).replace('{{NIGHT}}', b64(n))
    open('styles.css', 'w', encoding='utf-8').write(out)
    print('banner bytes', len(b64(d)), len(b64(n)))
