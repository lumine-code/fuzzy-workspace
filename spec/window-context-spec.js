const path = require("node:path");

describe("window-local fuzzy-workspace dialogs", () => {
  beforeEach(async () => {
    jasmine.useRealClock();
    jasmine.attachToDOM(lumine.workspace.getElement());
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
    expect(localHost.isVisible()).toBe(true);
    expect(remoteHost.isVisible()).toBe(true);
    expect(remoteHost.getModel().getElement().ownerDocument).toBe(extra.getDocument());
    await localHost.getModel().setQuery("first");
    await remoteHost.getModel().setQuery("second");
    expect(localHost.getModel().getQuery()).toBe("first");
    expect(remoteHost.getModel().getQuery()).toBe("second");
    await workspace.attachWindow(extra);
    expect(main.windowLists.has(extra)).toBe(false);
    expect(localHost.getModel().getQuery()).toBe("first");
  });

  it("keeps Launcher in the dialog's window after its captured pane moves", async () => {
    const workspace = lumine.workspace;
    const window = workspace.getMainWindow();
    const main = lumine.packages.getActivePackage("fuzzy-workspace").mainModule;
    const editor = await workspace.open(path.join(__dirname, "..", "README.md"), {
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
    expect(main.fileTarget(row, window)).toEqual({ path: editor.getPath(), pane });

    const extra = await workspace.detachPane(pane);

    expect(workspace.paneForItem(editor)).toBe(pane);
    expect(pane.getContainer().getWindow()).toBe(extra);
    expect(main.fileTarget(row, window)).toEqual({ path: editor.getPath(), pane: remaining });
  });
});
