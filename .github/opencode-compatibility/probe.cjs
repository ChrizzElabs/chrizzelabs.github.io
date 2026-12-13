const { Plugin } = require("@opencode/plugin/gui");
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(get, name) {
  const end = Date.now() + 12000;
  while (Date.now() < end) {
    const result = await get();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Missing ${name}`);
}

async function check(ctx) {
  const expected = process.env.COMPAT_EXPECTED_VERSION;
  if (!ctx.app.packaged || ctx.app.version !== expected)
    throw new Error(`Incorrect Desktop: ${ctx.app.version}, expected ${expected}`);

  const window = await until(() => BrowserWindow.getAllWindows().find(win => !win.isDestroyed()), "OpenCode window");
  const ui = expression => window.webContents.executeJavaScript(expression);
  const find = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const wait = (selector, label) => until(() => ui(`!!${find(selector)}`), label);
  const click = selector => ui(`${find(selector)}.click()`);

  await wait('[data-component="composer-editor"]', "routed chat composer");
  const quick = 'button:is([aria-label^="Quick Instructions: Button "],[aria-label^="Schnellanweisungen: Button "])';
  const savedInsert = `${quick}[aria-label*="COMPAT-INSERT"]`;
  const savedSend = `${quick}[aria-label*="COMPAT-SEND"]`;
  if (process.env.COMPAT_PERSISTENCE === "restore") {
    await wait(savedInsert, "Insert only shortcut after a full Desktop restart");
    await wait(savedSend, "Send immediately shortcut after a full Desktop restart");
    return ["Both new shortcut modes survived a full Desktop restart"];
  }
  const voice = "#opencode-voice-side-dock .voice-dock-settings-btn";
  await wait(voice, "Dictation settings button");
  await click(voice);
  await wait(".opencode-voice-clean-panel", "Dictation settings panel");
  await ui(`${find(".opencode-voice-clean-panel")}.closest('[role=dialog]')
    .querySelector('button[aria-label="Close"],button[aria-label="Schließen"]').click()`);

  await wait(quick, "Quick Instructions buttons");
  const checks = ["Quick Instructions buttons rendered", "Dictation settings opened"];
  if (process.env.COMPAT_CHECK_INSERT === "1") {
    const [original, other] = JSON.parse(process.env.COMPAT_TEST_SESSIONS);
    const switchTo = async id => {
      await ui(`window.dispatchEvent(new CustomEvent("chrizzelabs-compatibility-switch-chat",
        { detail: ${JSON.stringify(id)} }))`);
      await wait(`${quick}[aria-label*="${id}"]`, `routed synthetic chat ${id}`);
    };
    const add = 'button:is([aria-label^="Quick Instructions: Add · "],[aria-label^="Schnellanweisungen: Hinzufügen · "])';
    const addShortcut = async (text, mode) => {
      await click(add);
      await wait(".oc-shortcuts-editor textarea", "new Quick Instruction editor");
      await ui(`(() => {
        const editor = document.querySelector(".oc-shortcuts-editor");
        const input = editor.querySelector("textarea");
        input.value = ${JSON.stringify(text)};
        input.dispatchEvent(new Event("input", { bubbles: true }));
        const mode = editor.querySelector("select");
        mode.value = ${JSON.stringify(mode)};
        mode.dispatchEvent(new Event("change", { bubbles: true }));
        const dialog = editor.closest("[role=dialog]");
        [...dialog.querySelectorAll("button")].find(button => /^(Add|Hinzufügen)$/.test(button.textContent.trim())).click();
      })()`);
    };
    if (process.env.COMPAT_PERSISTENCE === "save") {
      await addShortcut("COMPAT-SEND", "send");
      await wait(savedSend, "saved Send immediately button");
    }
    await addShortcut("COMPAT-INSERT", "insert");
    const insert = `${savedInsert}[aria-label*="${original}"]`;
    await wait(insert, "saved Insert only button");
    const composer = find('[data-component="composer-editor"]');
    const draft = () => ui(`${composer}.textContent.replaceAll("\\u200b", "")`);
    window.focus();
    window.webContents.focus();
    const seed = async text => {
      await ui(`${composer}.focus()`);
      await window.webContents.insertText(text);
      await until(async () => await draft() === text, "seeded draft");
    };
    await switchTo(other);
    await seed("OTHERDRAFT");
    await switchTo(original);
    await seed("LEFTRIGHT");
    for (const keyCode of ["Home", "Right", "Right", "Right", "Right"]) {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode });
      await delay(65);
    }
    const { x, y } = await ui(`(() => {
      const rect = ${find(insert)}.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    window.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    window.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await switchTo(other);
    await until(async () => await draft() === "OTHERDRAFT", "unmodified draft in the other chat");
    await switchTo(original);
    try {
      await until(async () => await draft() === "LEFTCOMPAT-INSERTRIGHT", "Insert only preserved the draft at the cursor");
    } catch (error) {
      throw new Error(`${error.message}; observed synthetic draft: ${JSON.stringify(await draft())}`);
    }
    checks.push("Insert only preserved both drafts through a chat switch and did not send");
  }
  await ui(`window.dispatchEvent(new Event("chrizzelabs-compatibility-open-project-images"))`);
  await wait("#pi-appearance-title", "Project Images editor");
  checks.push("Project Images editor opened");
  return checks;
}

module.exports.default = Plugin.define({
  setup(ctx) {
    const imageEvent = "chrizzelabs-compatibility-open-project-images";
    const chatEvent = "chrizzelabs-compatibility-switch-chat";
    const open = () => ctx.commands.run("opencode-project-images.project-images-open");
    const switchChat = event => {
      const session = ctx.sessions.current();
      if (session) ctx.tabs.open({ server: session.server.id, id: event.detail }, { focus: true });
    };
    window.addEventListener(imageEvent, open);
    window.addEventListener(chatEvent, switchChat);
    return () => {
      window.removeEventListener(imageEvent, open);
      window.removeEventListener(chatEvent, switchChat);
    };
  },
  main(ctx) {
    const result = process.env.COMPAT_RESULT;
    if (!result) return;
    const write = data => {
      fs.writeFileSync(`${result}.partial`, JSON.stringify(data));
      fs.renameSync(`${result}.partial`, result);
    };
    void check(ctx).then(async checks => {
      if (process.env.COMPAT_PERSISTENCE === "save") await delay(1000);
      write({ ok: true, checks });
      if (process.env.COMPAT_PERSISTENCE === "save") app.quit();
    },
      error => write({ ok: false, error: String(error) }));
  },
});
