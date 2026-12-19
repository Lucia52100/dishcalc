#!/usr/bin/env python3
"""DishCalc lab-bench UI acceptance checks (real Chromium via Playwright).

Runs its own static server on 127.0.0.1:8813, exercises the first-screen
workflow, the tool-intro dialog (focus, Esc, backdrop, scroll lock), all three
calculators and their boundaries, responsive layouts, clipboard, local storage
and PWA offline behaviour. No third-party network access is used.

Usage:
    E:\\python\\python.exe tests/browser_acceptance.py
"""

from __future__ import annotations

import functools
import http.server
import re
import sys
import threading
import traceback
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
HOST = "127.0.0.1"
PORT = 8813
BASE = f"http://{HOST}:{PORT}/"
NEW_SW_VERSION = "dishcalc-v1.1.0-lab-bench"
NEW_CACHE = "dishcalc-shell-" + NEW_SW_VERSION
OLD_SW_VERSION = "dishcalc-v1.0.2-lab-bench"
OLD_CACHE = "dishcalc-shell-" + OLD_SW_VERSION


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep test output readable
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer((HOST, PORT), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread


def watch(page):
    problems = []
    page.on(
        "console",
        lambda msg: problems.append(f"console.{msg.type}: {msg.text}")
        if msg.type == "error"
        else None,
    )
    page.on("pageerror", lambda err: problems.append(f"pageerror: {err}"))
    return problems


def rect_of(page, selector):
    return page.evaluate(
        """(selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return {x: r.x, y: r.y, w: r.width, h: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right};
        }""",
        selector,
    )


def assert_visible_in_viewport(page, selector, height):
    rect = rect_of(page, selector)
    assert rect is not None, f"missing {selector}"
    assert rect["w"] > 0 and rect["h"] > 0, f"{selector} has no box: {rect}"
    assert rect["top"] >= -1, f"{selector} above viewport: {rect}"
    assert rect["bottom"] <= height + 1, f"{selector} below {height}px fold: {rect}"


def assert_no_horizontal_overflow(page, label=""):
    metrics = page.evaluate(
        """() => {
            const vw = window.innerWidth;
            const doc = document.documentElement;
            const body = document.body;
            const selectors = ['.site-header', '.page-head', '.bench', '.bench-notes', '.site-footer', '.result-card'];
            const boxes = selectors.map((sel) => {
                const el = document.querySelector(sel);
                if (!el) return null;
                const r = el.getBoundingClientRect();
                return {sel, left: r.left, right: r.right, width: r.width};
            }).filter(Boolean);
            return {
                vw,
                docScroll: doc.scrollWidth,
                bodyScroll: body.scrollWidth,
                boxes,
            };
        }"""
    )
    assert metrics["docScroll"] <= metrics["vw"] + 1, f"doc overflow {label}: {metrics}"
    assert metrics["bodyScroll"] <= metrics["vw"] + 1, f"body overflow {label}: {metrics}"
    for box in metrics["boxes"]:
        assert box["left"] >= -1.5, f"{box['sel']} overflows left {label}: {box}"
        assert box["right"] <= metrics["vw"] + 1.5, f"{box['sel']} overflows right {label}: {box}"


def fresh_context(browser):
    context = browser.new_context(viewport={"width": 1440, "height": 900})
    context.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
    page = context.new_page()
    errors = watch(page)
    return context, page, errors


def goto_fresh(page):
    """Open the app with empty saved state so each group starts like a first visit."""
    page.goto(BASE)
    page.evaluate("localStorage.removeItem('dishcalc.state.v1')")
    page.reload()


def test_first_screen(page, errors):
    page.goto(BASE)
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
    assert page.locator("#introDialog").count() == 1
    assert page.locator("#introDialog").evaluate("(d) => d.open") is False, "intro dialog must start closed"
    assert not page.locator("#introDialog").is_visible(), "intro dialog must not block first paint"

    assert page.locator('[role="tab"]').count() == 3
    assert page.locator("#tab-seed").get_attribute("aria-selected") == "true"
    assert page.locator("#panel-seed").is_visible()
    assert page.locator("#seed-targetPerWell").is_visible()
    assert page.locator("#seed-targetPerWell").input_value() == "10000"
    assert page.locator("#openIntro").is_visible()
    assert page.locator("#openIntro").inner_text().strip() == "工具介绍"

    card = page.locator("#resultCard").inner_text()
    for needle in ["66,000 个", "66 µL", "3.234 mL", "现有悬液够用", "预计剩余约 1.934 mL"]:
        assert needle in card, f"default seed result missing {needle!r}: {card!r}"
    assert page.locator("#copyResult").is_enabled()
    assert page.locator("#resetMode").is_visible()

    visible_text = page.locator("body").inner_text()
    for old in ["三类培养计算，先把数值算清楚", "先把数值算清楚", "实验记录旁的三个提示", "数字是算出来的"]:
        assert old not in visible_text, f"old copy still present: {old}"
    assert "？" not in visible_text and "?" not in visible_text, "visible copy must not use question-style hooks"
    h1 = page.locator("h1").inner_text().strip()
    assert h1 == "从实测值算出铺板配方、传代体积与倍增时间", f"unexpected h1: {h1!r}"

    for width, height in [(1440, 900), (1280, 800)]:
        page.set_viewport_size({"width": width, "height": height})
        page.reload()
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        for selector in [
            "#openIntro",
            "#tab-seed",
            "#seed-targetPerWell",
            "#resultHeadline",
            "#copyResult",
            "#resetMode",
        ]:
            assert_visible_in_viewport(page, selector, height)
        assert_no_horizontal_overflow(page, f"desktop {width}x{height}")

    page.set_viewport_size({"width": 1440, "height": 900})
    assert not errors, f"console/page errors: {errors}"


def test_calculators_states_copy_and_keys(page, errors):
    page.goto(BASE)
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")

    # Live seed calculation.
    page.locator("#seed-wells").fill("12")
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 6.6 mL 总体系")
    page.locator("#seed-wells").fill("6")

    # Insufficient stock: still valid arithmetic, warning state, copy allowed.
    page.locator("#seed-availableUl").fill("50")
    expect(page.locator("#resultStatus")).to_have_text("悬液不足")
    card_text = page.locator("#resultCard").inner_text()
    assert "现有悬液不足" in card_text and "还差约 0.016 mL" in card_text, card_text
    assert re.search(r"悬液.*还差 0\.016 mL", page.locator("#resultHeadline").inner_text()), "shortfall not in headline"
    assert page.locator(".stock-check--short").is_visible()
    assert page.locator("#copyResult").is_enabled()
    assert page.locator("#resultCard").get_attribute("data-state") == "attention"

    # Field validation, including hostile string input (must never become HTML).
    page.locator("#seed-wells").fill("1.5")
    expect(page.locator("#resultCard")).to_have_attribute("data-state", "invalid")
    expect(page.locator("#seed-wells")).to_have_attribute("aria-invalid", "true")
    assert "整数" in page.locator("#seed-wells-error").inner_text()
    assert page.locator("#errorBox").is_visible()
    assert page.locator("#copyResult").is_disabled()
    page.locator("#seed-wells").fill("<img src=x onerror=window.__dishXss=1>")
    expect(page.locator("#resultHeadline")).to_have_text("当前输入无法得到有效配方")
    assert page.locator("#resultContent img").count() == 0
    assert page.evaluate("window.__dishXss") is None, "input string executed as HTML"
    assert page.locator("#copyResult").is_disabled()

    # Over-concentration: error instead of negative medium volume.
    page.locator("#seed-wells").fill("1")
    page.locator("#seed-targetPerWell").fill("1000000")
    page.locator("#seed-wellVolumeUl").fill("100")
    page.locator("#seed-overagePercent").fill("0")
    page.locator("#seed-availableUl").fill("")
    expect(page.locator("#errorBox")).to_contain_text("超过配制总体积")
    expect(page.locator("#resultCard")).to_have_attribute("data-state", "invalid")
    assert page.locator("#copyResult").is_disabled()

    # Reset restores the current mode defaults and announces it.
    page.locator("#resetMode").click()
    expect(page.locator("#seed-targetPerWell")).to_have_value("10000")
    expect(page.locator("#seed-wells")).to_have_value("6")
    expect(page.locator("#seed-availableUl")).to_have_value("2000")
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
    expect(page.locator("#toast")).to_be_visible()
    assert "已恢复「铺板」的默认数值" in page.locator("#toast").inner_text()
    assert page.locator("#copyResult").is_enabled()

    # Copy writes a plain-text recipe for this mode only.
    page.locator("#copyResult").click()
    expect(page.locator("#toast")).to_contain_text("已复制")
    clip = page.evaluate("navigator.clipboard.readText()")
    assert "【皿算 · 铺板】" in clip, clip
    assert "66,000 个" in clip and "3.234 mL" in clip and "66 µL" in clip, clip
    assert "【皿算 · 传代】" not in clip and "<" not in clip, clip

    # Keyboard tab navigation (roving tabindex + arrow keys).
    page.locator("#tab-seed").focus()
    page.keyboard.press("ArrowRight")
    expect(page.locator("#tab-split")).to_have_attribute("aria-selected", "true")
    assert page.evaluate("document.activeElement.id") == "tab-split"
    assert page.locator("#panel-split").is_visible() and not page.locator("#panel-seed").is_visible()

    # Split defaults.
    split_text = page.locator("#resultCard").inner_text()
    for needle in ["每瓶取 1.667 mL 旧悬液", "3.333 mL", "6.667 mL", "2.667 mL", "1,666,666.7 个"]:
        assert needle in split_text, f"split default missing {needle!r}: {split_text!r}"

    # Split boundary: 1:2, 2 mL final, 3 flasks, 5 mL stock -> 1 mL + 1 mL each, 2 mL left.
    page.locator("#split-stockVolumeMl").fill("5")
    page.locator("#split-splitRatio").fill("2")
    page.locator("#split-volumePerFlaskMl").fill("2")
    page.locator("#split-flasks").fill("3")
    expect(page.locator("#resultHeadline")).to_have_text("每瓶取 1 mL 旧悬液")
    split_text = page.locator("#resultCard").inner_text()
    for needle in ["每瓶补 1 mL 新鲜培养基", "合计旧悬液", "合计新鲜培养基", "现有 5 mL，预计剩余约 2 mL", "1,000,000 个"]:
        assert needle in split_text, f"split boundary missing {needle!r}: {split_text!r}"

    # Split shortage is an explicit error, copy disabled.
    page.locator("#split-volumePerFlaskMl").fill("10")
    page.locator("#split-flasks").fill("2")
    expect(page.locator("#errorBox")).to_contain_text("需要旧悬液 10 mL")
    expect(page.locator("#errorBox")).to_contain_text("超过现有 5 mL")
    expect(page.locator("#resultCard")).to_have_attribute("data-state", "invalid")
    assert page.locator("#copyResult").is_disabled()
    page.locator("#resetMode").click()
    expect(page.locator("#split-stockVolumeMl")).to_have_value("6")
    expect(page.locator("#resultHeadline")).to_have_text("每瓶取 1.667 mL 旧悬液")

    # Growth default: 8x over 48 h -> PD 3, DT 16 h, model warning kept.
    page.locator("#tab-growth").click()
    expect(page.locator("#resultHeadline")).to_have_text("倍增时间约 16 h")
    growth_text = page.locator("#resultCard").inner_text()
    for needle in ["8 ×", "3 次", "16 h", "指数增长模型估算", "不能据此判断健康", "非指数期只能视为表观值"]:
        assert needle in growth_text, f"growth default missing {needle!r}: {growth_text!r}"
    assert page.locator("#warningList").is_visible()

    # Non-integer fold keeps log2 math.
    page.locator("#growth-startCount").fill("2")
    page.locator("#growth-endCount").fill("5")
    page.locator("#growth-hours").fill("24")
    expect(page.locator("#resultHeadline")).to_have_text("倍增时间约 18.16 h")

    # Equal / declining counts are rejected with specific explanations.
    page.locator("#growth-startCount").fill("100")
    page.locator("#growth-endCount").fill("100")
    expect(page.locator("#errorBox")).to_contain_text("没有净增长")
    expect(page.locator("#resultCard")).to_have_attribute("data-state", "invalid")
    assert page.locator("#copyResult").is_disabled()
    page.locator("#growth-endCount").fill("80")
    expect(page.locator("#errorBox")).to_contain_text("低于起始")
    page.locator("#resetMode").click()
    expect(page.locator("#growth-startCount")).to_have_value("100000")
    expect(page.locator("#resultHeadline")).to_have_text("倍增时间约 16 h")
    assert not errors, f"console/page errors: {errors}"


def test_intro_dialog(page, errors):
    page.set_viewport_size({"width": 1440, "height": 900})
    goto_fresh(page)
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
    dialog = page.locator("#introDialog")
    assert dialog.evaluate("(d) => d.open") is False

    # Open from the header entry.
    page.locator("#openIntro").click()
    expect(dialog).to_be_visible()
    assert dialog.evaluate("(d) => d.open") is True
    assert dialog.get_attribute("aria-labelledby") == "introTitle"
    assert dialog.get_attribute("aria-describedby") == "introSummary"
    assert page.locator("#introTitle").is_visible()
    assert page.locator("#introSummary").is_visible()
    assert page.locator('[role="dialog"]').count() == 1

    text = dialog.inner_text()
    for needle in [
        "用途",
        "默认示例",
        "公式",
        "适用边界",
        "1 : r",
        "V_total",
        "DT = h ÷ PD",
        "不构成医疗建议",
        "0.066 mL",
        "16 h",
        "只保存在本机",
    ]:
        assert needle in text, f"intro dialog missing {needle!r}"
    assert dialog.locator('a[href="docs/GUIDE.html"]').count() >= 1
    for href in dialog.locator("nav a").evaluate_all("els => els.map(e => e.getAttribute('href'))"):
        assert href.startswith("#")
        assert page.locator(href).count() == 1, f"dialog nav target missing: {href}"

    # Focus lands inside the dialog and the page behind is locked.
    assert page.evaluate("document.activeElement.id") == "closeIntro"
    assert page.evaluate("document.documentElement.classList.contains('dialog-open')") is True
    assert page.evaluate("getComputedStyle(document.documentElement).overflow") == "hidden"
    box = rect_of(page, "#introDialog")
    assert box["left"] >= 20 and box["right"] <= 1420, f"desktop dialog must leave backdrop visible: {box}"
    assert box["top"] >= 10 and box["bottom"] <= 890, f"desktop dialog must fit viewport: {box}"

    # Background cannot scroll; inner content can.
    page.mouse.move(6, 450)
    page.mouse.wheel(0, 700)
    page.wait_for_timeout(120)
    assert page.evaluate("window.scrollY") == 0, "background scrolled while dialog open"
    body_scroll = page.locator(".intro-body").evaluate(
        "el => ({sh: el.scrollHeight, ch: el.clientHeight})"
    )
    assert body_scroll["sh"] > body_scroll["ch"], f"intro body should scroll at 900px height: {body_scroll}"
    page.locator(".intro-body").hover()
    page.mouse.wheel(0, 500)
    page.wait_for_timeout(200)
    assert page.locator(".intro-body").evaluate("el => el.scrollTop") > 0, "intro dialog inner scroll failed"

    # Focus trap: Shift+Tab from first wraps to last; many Tabs stay inside dialog.
    page.locator("#closeIntro").focus()
    page.keyboard.press("Shift+Tab")
    inside = page.evaluate("document.getElementById('introDialog').contains(document.activeElement)")
    assert inside, "Shift+Tab escaped the dialog"
    for _ in range(14):
        page.keyboard.press("Tab")
        inside = page.evaluate("document.getElementById('introDialog').contains(document.activeElement)")
        assert inside, "Tab escaped the modal dialog focus trap"
    page.locator("#closeIntro").focus()

    # Escape closes, unlocks scroll and returns focus to the trigger.
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"
    assert page.evaluate("document.documentElement.classList.contains('dialog-open')") is False
    assert page.evaluate("getComputedStyle(document.documentElement).overflow") != "hidden"
    assert page.locator("#openIntro").get_attribute("aria-expanded") == "false"

    # Backdrop click closes and returns focus.
    page.locator("#openIntro").click()
    expect(dialog).to_be_visible()
    page.mouse.click(8, 8)
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"

    # Close buttons (top and bottom).
    page.locator("#openIntro").click()
    expect(dialog).to_be_visible()
    page.locator("#closeIntro").click()
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"
    page.locator("#openIntro").click()
    expect(dialog).to_be_visible()
    page.locator("#closeIntroBottom").click()
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"

    # Keyboard opening works and keeps focus management.
    page.locator("#openIntro").focus()
    page.keyboard.press("Enter")
    expect(dialog).to_be_visible()
    assert page.evaluate("document.activeElement.id") == "closeIntro"
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"

    # Mobile: dialog fits inside 390px, stays usable and scrolls internally.
    page.set_viewport_size({"width": 390, "height": 844})
    page.reload()
    expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
    page.locator("#openIntro").click()
    expect(dialog).to_be_visible()
    mbox = rect_of(page, "#introDialog")
    assert mbox["left"] >= 0 and mbox["right"] <= 390, f"mobile dialog overflows: {mbox}"
    assert mbox["top"] >= 0 and mbox["bottom"] <= 844, f"mobile dialog taller than viewport: {mbox}"
    assert_no_horizontal_overflow(page, "mobile dialog open")
    close_h = rect_of(page, "#closeIntro")["h"]
    assert close_h >= 40, f"mobile close button too small: {close_h}"
    assert page.locator(".intro-body").evaluate("el => el.scrollHeight > el.clientHeight"), "mobile intro should scroll"
    page.locator(".intro-body").hover()
    page.mouse.wheel(0, 400)
    page.wait_for_timeout(150)
    assert page.locator(".intro-body").evaluate("el => el.scrollTop") > 0, "mobile intro did not scroll"
    page.keyboard.press("Escape")
    expect(dialog).to_be_hidden()
    assert page.evaluate("document.activeElement.id") == "openIntro"
    assert not errors, f"console/page errors: {errors}"


def test_responsive_layouts(page, errors):
    for width, height in [(1440, 900), (1280, 800), (768, 1024), (390, 844), (320, 780)]:
        page.set_viewport_size({"width": width, "height": height})
        goto_fresh(page)
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        assert_no_horizontal_overflow(page, f"{width}x{height} seed")
        layout = page.evaluate(
            """() => {
                const bench = getComputedStyle(document.querySelector('.bench')).gridTemplateColumns;
                const h1 = getComputedStyle(document.querySelector('h1')).fontSize;
                const input = getComputedStyle(document.querySelector('#seed-targetPerWell')).fontSize;
                return {bench, h1, input};
            }"""
        )
        if width >= 1280:
            assert len(layout["bench"].split()) >= 2, f"desktop bench must be two panes: {layout}"
            assert float(layout["h1"].replace("px", "")) >= 32, layout
        if width <= 390:
            assert len(layout["bench"].split()) == 1, f"mobile bench must stack: {layout}"
            assert float(layout["input"].replace("px", "")) >= 16, f"mobile input font too small: {layout}"
            rect = rect_of(page, "#seed-targetPerWell")
            assert rect["h"] >= 44, f"mobile input touch target too small: {rect}"
            for sel, minimum in [("#tab-seed", 48), ("#openIntro", 40), ("#resetMode", 40)]:
                h = rect_of(page, sel)["h"]
                assert h >= minimum, f"{sel} touch target {h} < {minimum}"

        for mode in ("seed", "split", "growth"):
            page.locator(f"#tab-{mode}").click()
            assert_no_horizontal_overflow(page, f"{width}x{height} {mode}")
            headline = page.locator("#resultHeadline").inner_text()
            assert len(headline) > 4, f"empty result headline in {mode}"
            if width == 390:
                ch = rect_of(page, "#copyResult")["h"]
                assert ch >= 44, f"mobile copy button too short: {ch}"
                # Tools and the first input must be in the first viewport.
                if mode == "seed":
                    page.locator("#resetMode").click()
                    for sel in ["#openIntro", "#tab-seed", "#seed-targetPerWell", "#resultHeadline"]:
                        assert_visible_in_viewport(page, sel, height)

        # Error state and expanded steps must not cause overflow at any width.
        page.locator("#tab-growth").click()
        page.locator("#growth-endCount").fill("1")
        assert_no_horizontal_overflow(page, f"{width}x{height} invalid")
        page.locator("#resetMode").click()
        page.locator("#stepsPanel summary").click()
        assert_no_horizontal_overflow(page, f"{width}x{height} steps open")
        expect(page.locator("#stepsList li").first).to_be_visible()

        # Hidden dialog must not create overflow; open dialog must stay bounded.
        page.locator("#openIntro").click()
        expect(page.locator("#introDialog")).to_be_visible()
        assert_no_horizontal_overflow(page, f"{width}x{height} dialog")
        dbox = rect_of(page, "#introDialog")
        assert dbox["left"] >= -1 and dbox["right"] <= width + 1, f"dialog overflows at {width}: {dbox}"
        assert dbox["top"] >= -1 and dbox["bottom"] <= height + 1, f"dialog taller than viewport at {width}: {dbox}"
        page.keyboard.press("Escape")
        expect(page.locator("#introDialog")).to_be_hidden()

        # Open dialog + offline-safe fonts shouldn't leave scroll lock behind.
        assert page.evaluate("document.documentElement.classList.contains('dialog-open')") is False
        assert not errors, f"console/page errors at {width}: {errors}"


def test_local_storage_resilience(browser):
    context, page, errors = fresh_context(browser)
    try:
        page.goto(BASE)
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        page.evaluate("localStorage.setItem('dishcalc.state.v1', '{broken json')")
        page.reload()
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        page.locator("#seed-wells").fill("8")
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 4.4 mL 总体系")
        page.wait_for_timeout(450)
        page.reload()
        expect(page.locator("#seed-wells")).to_have_value("8")
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 4.4 mL 总体系")
        assert not errors, f"console/page errors: {errors}"
    finally:
        context.close()


def test_pwa_offline(browser):
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()
    errors = watch(page)
    try:
        page.goto(BASE)
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        page.evaluate(
            """async () => {
                const reg = await navigator.serviceWorker.ready;
                if (!navigator.serviceWorker.controller) {
                    await new Promise((resolve) => {
                        navigator.serviceWorker.addEventListener('controllerchange', resolve, {once: true});
                        setTimeout(resolve, 1500);
                    });
                }
                return reg.active ? reg.active.state : null;
            }"""
        )
        page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=8000)
        keys = page.evaluate("caches.keys()")
        assert NEW_CACHE in keys, f"new SW cache missing: {keys}"
        assert OLD_CACHE not in keys, f"stale SW cache still present: {keys}"

        # Reload once online so the controlled page is served by the new worker.
        page.reload()
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=8000)

        context.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        expect(page.locator("h1")).to_have_text("从实测值算出铺板配方、传代体积与倍增时间")
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 3.3 mL 总体系")
        page.locator("#seed-wells").fill("12")
        expect(page.locator("#resultHeadline")).to_contain_text("拟配 6.6 mL 总体系")
        page.locator("#tab-split").click()
        expect(page.locator("#resultHeadline")).to_have_text("每瓶取 1.667 mL 旧悬液")
        page.locator("#openIntro").click()
        expect(page.locator("#introDialog")).to_be_visible()
        page.keyboard.press("Escape")
        expect(page.locator("#introDialog")).to_be_hidden()

        # Offline guide still loads from the precache.
        page.goto(BASE + "docs/GUIDE.html", wait_until="domcontentloaded")
        expect(page.locator("h1")).to_be_visible()
        assert "公式" in page.locator("h1").inner_text(), page.locator("h1").inner_text()
        assert not errors, f"offline console/page errors: {errors}"
    finally:
        context.close()


def main():
    server, thread = start_server()
    failed = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                context, page, errors = fresh_context(browser)
                try:
                    tests = [
                        ("first screen functional", lambda: test_first_screen(page, errors)),
                        ("calculators, states, copy, keys", lambda: test_calculators_states_copy_and_keys(page, errors)),
                        ("intro dialog", lambda: test_intro_dialog(page, errors)),
                        ("responsive layouts", lambda: test_responsive_layouts(page, errors)),
                    ]
                    for name, fn in tests:
                        try:
                            fn()
                            print(f"PASS: {name}")
                        except Exception as exc:  # noqa: BLE001 - report every group
                            failed.append(name)
                            print(f"FAIL: {name}: {exc}")
                            traceback.print_exc(limit=2)
                finally:
                    context.close()

                for name, fn in [
                    ("local storage resilience", lambda: test_local_storage_resilience(browser)),
                    ("pwa offline", lambda: test_pwa_offline(browser)),
                ]:
                    try:
                        fn()
                        print(f"PASS: {name}")
                    except Exception as exc:  # noqa: BLE001
                        failed.append(name)
                        print(f"FAIL: {name}: {exc}")
                        traceback.print_exc(limit=2)
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)

    if failed:
        print(f"\n{len(failed)} group(s) failed: {', '.join(failed)}")
        return 1
    print("\nAll browser acceptance checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
