const { Plugin } = require("@opencode/plugin/gui");
const { BrowserWindow } = require("electron");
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
  const voice = "#opencode-voice-side-dock .voice-dock-settings-btn";
  await wait(voice, "Dictation settings button");
  await click(voice);
  await wait(".opencode-voice-clean-panel", "Dictation settings panel");
  await ui(`${find(".opencode-voice-clean-panel")}.closest('[role=dialog]')
    .querySelector('button[aria-label="Close"],button[aria-label="Schließen"]').click()`);

  const quick = 'button:is([aria-label^="Quick Instructions: Button "],[aria-label^="Schnellanweisungen: Button "])';
  await wait(quick, "Quick Instructions buttons");
  const checks = ["Quick Instructions buttons rendered", "Dictation settings opened"];
  if (process.env.COMPAT_CHECK_INSERT === "1") {
    const add = 'button:is([aria-label^="Quick Instructions: Add · "],[aria-label^="Schnellanweisungen: Hinzufügen · "])';
    await click(add);
    await wait(".oc-shortcuts-editor textarea", "new Quick Instruction editor");
    await ui(`(() => {
      const editor = document.querySelector(".oc-shortcuts-editor");
      const input = editor.querySelector("textarea");
      input.value = "COMPAT-INSERT";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const mode = editor.querySelector("select");
      mode.value = "insert";
      mode.dispatchEvent(new Event("change", { bubbles: true }));
      const dialog = editor.closest("[role=dialog]");
      [...dialog.querySelectorAll("button")].find(button => /^(Add|Hinzufügen)$/.test(button.textContent.trim())).click();
    })()`);
    const insert = `${quick}[aria-label*="COMPAT-INSERT"]`;
    await wait(insert, "saved Insert only button");
    await ui(`(async () => {
      const composer = document.querySelector('[data-component="composer-editor"]');
      composer.focus();
      document.execCommand("insertText", false, "LEFT RIGHT");
      const walker = document.createTreeWalker(composer, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode();
      while (text && !text.data.includes("LEFT")) text = walker.nextNode();
      if (!text) throw new Error("Could not place the cursor in the test draft");
      const selection = window.getSelection();
      selection.collapse(text, text.data.indexOf("LEFT") + 4);
      await new Promise(resolve => requestAnimationFrame(resolve));
    })()`);
    await click(insert);
    await until(() => ui(`${find('[data-component="composer-editor"]')}.textContent === "LEFTCOMPAT-INSERT RIGHT"`),
      "Insert only text at the cursor with the original draft preserved");
    checks.push("Insert only preserved the draft and did not send");
  }
  await ui(`window.dispatchEvent(new Event("chrizzelabs-compatibility-open-project-images"))`);
  await wait("#pi-appearance-title", "Project Images editor");
  checks.push("Project Images editor opened");
  return checks;
}

module.exports.default = Plugin.define({
  setup(ctx) {
    const event = "chrizzelabs-compatibility-open-project-images";
    const open = () => ctx.commands.run("opencode-project-images.project-images-open");
    window.addEventListener(event, open);
    return () => window.removeEventListener(event, open);
  },
  main(ctx) {
    const result = process.env.COMPAT_RESULT;
    if (!result) return;
    const write = data => {
      fs.writeFileSync(`${result}.partial`, JSON.stringify(data));
      fs.renameSync(`${result}.partial`, result);
    };
    void check(ctx).then(checks => write({ ok: true, checks }),
      error => write({ ok: false, error: String(error) }));
  },
});
