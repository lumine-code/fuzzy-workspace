const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("window-local fuzzy-workspace dialogs", () => {
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("fuzzy-workspace");
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("fuzzy-workspace");
    await lumine.workspace.discardEditorWindows();
  });
  it("keeps concurrent queries in their own native documents and releases the closing host", async () => {
    const workspace = lumine.workspace;
    const mainWindow = workspace.getMainWindow();
    const first = await workspace.open();
    const extra = await workspace.openEditorWindow({ show: false });
    const second = workspace.buildTextEditor();
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    await lumine.commands.dispatch(first.getElement(), "fuzzy-workspace:toggle");
    await lumine.commands.dispatch(second.getElement(), "fuzzy-workspace:toggle");
    const main = lumine.packages.getActivePackage("fuzzy-workspace").mainModule;
    const localHost = main.windowLists.get(mainWindow).host;
    const remoteHost = main.windowLists.get(extra).host;
    assert.equal(localHost.isVisible(), true);
    assert.equal(remoteHost.isVisible(), true);
    assert.equal(remoteHost.getModel().getElement().ownerDocument, extra.getDocument());
    await localHost.getModel().setQuery("first");
    await remoteHost.getModel().setQuery("second");
    assert.equal(localHost.getModel().getQuery(), "first");
    assert.equal(remoteHost.getModel().getQuery(), "second");
    await workspace.attachWindow(extra);
    assert.equal(main.windowLists.has(extra), false);
    assert.equal(localHost.getModel().getQuery(), "first");
  });

  it("keeps Launcher in the dialog's window after its captured pane moves", async () => {
    const workspace = lumine.workspace;
    const window = workspace.getMainWindow();
    const main = lumine.packages.getActivePackage("fuzzy-workspace").mainModule;
    const editor = await workspace.open(path.join(__dirname, "../..", "README.md"), {
      opener: "text-editor",
    });
    const pane = workspace.paneForItem(editor);
    const remaining = pane.splitRight({ activate: false });
    pane.activate();
    const host = main.ensureSelectList(window);
    await host.show();
    const row = host
      .getModel()
      .getItems()
      .find(({ paneItem }) => paneItem === editor);
    assert.deepEqual(main.fileTarget(row, window), { path: editor.getPath(), pane });

    const extra = await workspace.detachPane(pane);

    assert.equal(workspace.paneForItem(editor), pane);
    assert.equal(pane.getContainer().getWindow(), extra);
    assert.deepEqual(main.fileTarget(row, window), { path: editor.getPath(), pane: remaining });
  });
});
