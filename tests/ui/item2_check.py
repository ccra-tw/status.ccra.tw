"""PLAN 第 2 項驗收：用假的 /api/status 與事件檔，截 1280／390 兩寬並逐項檢查。
用法：python -I item2_check.py <輸出資料夾>   （本機 http://127.0.0.1:8791 要先開著，根目錄＝repo）"""
import sys, json, datetime as dt
sys.stdout.reconfigure(encoding="utf-8")
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
BASE = "http://127.0.0.1:8791/index.html"
IDS = ["ccra-web", "web-1919", "case-1919", "shortlink", "focus-web", "foodbank"]
UTC = dt.timezone.utc
now = dt.datetime.now(UTC)
tw_today = (now + dt.timedelta(hours=8)).date()
dates = [(tw_today - dt.timedelta(days=k)).isoformat() for k in range(29, -1, -1)]


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def api(age_min=1, detect=(), gaps=()):
    svcs = []
    for i in IDS:
        days = []
        for d in dates:
            if i == "foodbank" and d in gaps:
                if gaps[d] == "missing":
                    continue
                days.append({"date": d, "status": "nodata"})
            else:
                days.append({"date": d, "status": "detect" if (i in detect and d == dates[-1]) else "ok"})
        svcs.append({"id": i, "status": "detect" if i in detect else "ok", "last_checked": iso(now), "days": days})
    return {"generated_at": iso(now - dt.timedelta(minutes=age_min)), "services": svcs}


GAPS = {dates[3]: "missing", dates[10]: "nodata", dates[20]: "missing"}
OPEN_INC = {
    "title": "<img src=x onerror=alert(1)>短網址暫停新增（維護中）", "service": "shortlink", "status": "maint", "step": "fixing",
    "start": iso(now - dt.timedelta(hours=2)), "todo": "已建立的短網址照常可用。",
    "updates": [{"at": iso(now - dt.timedelta(hours=1)), "step": "fixing", "text": "更新中。"},
                {"at": iso(now - dt.timedelta(hours=2)), "step": "found", "text": "開始維護。"}]}

state = {"api": None, "status": 200, "extra_inc": False}


def handle_api(route):
    if state["status"] != 200:
        route.fulfill(status=state["status"], body="err")
    else:
        route.fulfill(status=200, content_type="application/json", body=json.dumps(state["api"]))


def handle_idx(route):
    files = ["2026-12-24-example.json"] + (["open.json"] if state["extra_inc"] else [])
    route.fulfill(status=200, content_type="application/json", body=json.dumps({"files": files}))


def handle_open(route):
    route.fulfill(status=200, content_type="application/json", body=json.dumps(OPEN_INC))


def read(pg):
    st = [pg.locator("#svc > li").nth(k).locator(".state").inner_text() for k in range(pg.locator("#svc > li").count())]
    fb = pg.locator("#svc > li").nth(5)
    return {
        "updated": pg.inner_text("#updated"),
        "states": st,
        "foodbank_days": {c: fb.locator(".d-" + c).count() for c in ("ok", "nodata", "detect")},
        "short_days_maint": pg.locator("#svc > li").nth(3).locator(".d-maint").count(),
        "scrollW": pg.evaluate("document.documentElement.scrollWidth"),
        "imgs": pg.locator("img").count(),
    }


CASES = [
    ("1_ok", dict(api=api(), status=200, extra_inc=False)),
    ("2_detect", dict(api=api(detect=("ccra-web",)), status=200, extra_inc=True)),
    ("3_stale", dict(api=api(age_min=11), status=200, extra_inc=False)),
    ("4_500", dict(api=None, status=500, extra_inc=False)),
    ("6_gaps", dict(api=api(gaps=GAPS), status=200, extra_inc=False)),
]

with sync_playwright() as p:
    b = p.chromium.launch()
    for w, h in ((1280, 900), (390, 844)):
        for name, cfg in CASES:
            state.update(cfg)
            pg = b.new_page(viewport={"width": w, "height": h})
            pg.route("**/api/status", handle_api)
            pg.route("**/incidents/index.json", handle_idx)
            pg.route("**/incidents/open.json", handle_open)
            pg.goto(BASE); pg.wait_for_timeout(700)
            print(w, name, json.dumps(read(pg), ensure_ascii=False))
            pg.screenshot(path=f"{OUT}/item2_{name}_{w}.png", full_page=True)
            pg.close()
        # ⑤ 斷更後恢復：先過期，再換新資料，等頁面自己下一輪（呼叫同一個 refresh）
        state.update(api=api(age_min=11), status=200, extra_inc=False)
        pg = b.new_page(viewport={"width": w, "height": h})
        pg.route("**/api/status", handle_api); pg.route("**/incidents/index.json", handle_idx)
        pg.goto(BASE); pg.wait_for_timeout(700)
        before = read(pg)["states"][0]
        state.update(api=api())
        pg.evaluate("refresh()"); pg.wait_for_timeout(500)
        r = read(pg)
        print(w, "5_recover", "before:", before, "after:", json.dumps(r, ensure_ascii=False))
        pg.screenshot(path=f"{OUT}/item2_5_recover_{w}.png", full_page=True)
        pg.close()

    # 鍵盤：只用 Tab 走完全頁；展開鈕用 Enter
    state.update(api=api(), status=200, extra_inc=True)
    pg = b.new_page(viewport={"width": 1280, "height": 900})
    pg.route("**/api/status", handle_api); pg.route("**/incidents/index.json", handle_idx); pg.route("**/incidents/open.json", handle_open)
    pg.goto(BASE); pg.wait_for_timeout(700)
    seen = []
    for _ in range(8):
        pg.keyboard.press("Tab")
        seen.append(pg.evaluate("(document.activeElement.tagName+' '+(document.activeElement.textContent||'').trim()).slice(0,40)"))
    print("tab:", seen)
    pg.keyboard.press("Shift+Tab"); pg.keyboard.press("Shift+Tab")
    pg.focus("button.more"); pg.keyboard.press("Enter"); pg.wait_for_timeout(200)
    print("enter:", pg.locator("button.more").first.get_attribute("aria-expanded"), "upd visible:", pg.locator("ol.upd").first.is_visible())
    print("focus outline:", pg.evaluate("getComputedStyle(document.activeElement).outlineStyle+' '+getComputedStyle(document.activeElement).outlineWidth"))
    # 讀螢幕報讀用的無障礙樹（NVDA 實念要人工做；這裡看念得出來的文字）
    print("aria svc0:\n" + pg.locator("#svc > li").first.aria_snapshot()[:900])
    print("aria inc0:\n" + pg.locator(".inc").first.aria_snapshot()[:700])
    b.close()
