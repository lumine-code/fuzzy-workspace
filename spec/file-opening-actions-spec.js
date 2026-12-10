const path = require("path");
const { CompositeDisposable } = require("lumine");

describe("fuzzy-workspace saved file alternatives", () => {
  let main, editor, host, list, window, pane, leases, external;
  const filename = path.join(__dirname, "..", "README.md");

  beforeEach(async () => {
    jasmine.useRealClock();
    jasmine.attachToDOM(lumine.workspace.getElement());
    editor = await lumine.workspace.open(filename, { opener: "text-editor" });
    window = lumine.workspace.getMainWindow();
    pane = lumine.workspace.getActivePane().splitRight();
    pane.activate();
    main = (await lumine.packages.activatePackage("fuzzy-workspace")).mainModule;
    external = (await lumine.packages.activatePackage("open-external")).mainModule;
    host = main.ensureSelectList(window);
    list = host.getModel();
    leases = new CompositeDisposable();
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === editor));
  });

  afterEach(async () => {
    leases.dispose();
    await lumine.packages.deactivatePackage("fuzzy-workspace");
  });

  async function click(modifiers) {
    const done = new Promise((resolve) => {
      const lease = list.onDidFinishAction((result) => {
        lease.dispose();
        resolve(result);
      });
    });
    list
      .getElement()
      .querySelector('[role="option"].selected')
      .dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          ...modifiers,
        }),
      );
    return done;
  }

  it("opens the chooser for the selected file in the pane captured when the list opened", async () => {
    await lumine.packages.deactivatePackage("launcher");
    const choose = jasmine.createSpy("choose opener").and.resolveTo();
    leases.add(lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: choose }));
    lumine.workspace
      .getPanes()
      .find((candidate) => candidate !== pane)
      .activate();
    expect((await click({ altKey: true })).status).toBe("success");
    expect(choose).toHaveBeenCalledOnceWith({ path: filename, pane });
  });

  it("cleans up only the retired Launcher provider and accepts a later provider", async () => {
    await lumine.packages.deactivatePackage("launcher");
    const item = list.getSelectedItem();
    const previous = jasmine.createSpy("previous launcher").and.resolveTo();
    const next = jasmine.createSpy("next launcher").and.resolveTo();
    const firstEdge = lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: previous });
    leases.add(firstEdge);
    firstEdge.dispose();

    await expectAsync(
      main.performFileAction(item, "with", undefined, window),
    ).toBeRejectedWithError("The Launcher package is not available.");

    leases.add(lumine.packages.serviceHub.provide("launcher", "1.0.0", { open: next }));
    await main.performFileAction(item, "with", undefined, window);
    expect(previous).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnceWith({ path: filename, pane });
  });

  for (const [serviceName, mode, method] of [
    ["launcher", "with", "open"],
    ["open-external", "external", "openExternal"],
  ]) {
    it(`restores the previous ${serviceName} provider for new actions without replaying an open`, async () => {
      await lumine.packages.deactivatePackage(serviceName);
      const item = list.getSelectedItem();
      const result = Promise.withResolvers();
      const oldOpen = jasmine.createSpy("older opener").and.resolveTo("older result");
      const newOpen = jasmine.createSpy("newer opener").and.returnValue(result.promise);
      const older = { [method]: oldOpen };
      const hub = lumine.packages.serviceHub;
      const first = hub.provide(serviceName, "1.0.0", older);
      const second = hub.provide(serviceName, "1.0.0", { [method]: newOpen });
      leases.add(first, second);

      const handedOff = main.performFileAction(item, mode, undefined, window);
      second.dispose();
      expect(await main.performFileAction(item, mode, undefined, window)).toBe("older result");
      result.resolve("newer result");
      expect(await handedOff).toBe("newer result");

      const duplicate = hub.provide(serviceName, "1.0.0", older);
      leases.add(duplicate);
      first.dispose();
      expect(await main.performFileAction(item, mode, undefined, window)).toBe("older result");
      duplicate.dispose();
      await expectAsync(
        main.performFileAction(item, mode, undefined, window),
      ).toBeRejectedWithError(/not available/);
      const target = mode === "with" ? { path: filename, pane } : filename;
      expect(newOpen).toHaveBeenCalledOnceWith(target);
      expect(oldOpen.calls.allArgs()).toEqual([[target], [target]]);
    });
  }

  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true, shiftKey: true }]) {
    it(`selects without opening for ${modifiers.ctrlKey ? "Ctrl+Shift" : "Shift"}-click`, async () => {
      const selected = list.getItems()[0];
      await list.selectNone();
      const open = spyOn(lumine.workspace, "open").and.callThrough();
      const action = spyOn(list, "runAction").and.callThrough();
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        ...modifiers,
      });
      list.getElement().querySelector('[role="option"]').dispatchEvent(event);
      await Promise.resolve();

      expect(event.defaultPrevented).toBe(true);
      expect(list.getSelectedItem()).toBe(selected);
      expect(action).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(host.isVisible()).toBe(true);
    });
  }

  it("routes Ctrl+Alt-click and Alt+Shift-click through the external service", async () => {
    const open = spyOn(external, "openExternal").and.resolveTo("");
    const show = spyOn(external, "showInFolder").and.resolveTo("");
    const workspaceOpen = spyOn(lumine.workspace, "open").and.callThrough();
    expect((await click({ ctrlKey: true, altKey: true })).status).toBe("success");
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === editor));
    expect((await click({ altKey: true, shiftKey: true })).status).toBe("success");
    expect(open).toHaveBeenCalledOnceWith(filename);
    expect(show).toHaveBeenCalledOnceWith(filename);
    expect(workspaceOpen).not.toHaveBeenCalled();
  });

  it("uses the remaining external provider and reports when none is available", async () => {
    await lumine.packages.deactivatePackage("open-external");
    const item = list.getSelectedItem();
    const retired = jasmine.createSpy("retired external opener").and.resolveTo("");
    const current = jasmine.createSpy("current external opener").and.resolveTo("");
    const hub = lumine.packages.serviceHub;
    const first = hub.provide("open-external", "1.0.0", {
      openExternal: retired,
      showInFolder: retired,
    });
    const second = hub.provide("open-external", "1.0.0", {
      openExternal: current,
      showInFolder: current,
    });
    leases.add(first, second);

    first.dispose();
    await main.performFileAction(item, "external", undefined, window);
    expect(retired).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledOnceWith(filename);

    second.dispose();
    const message = "The Open External service is not available.";
    await expectAsync(
      list.runAction("fuzzy-workspace:show-selected-in-folder"),
    ).toBeRejectedWithError(message);
    expect(list.getStatus()).toEqual({ type: "error", message });
    expect(current).toHaveBeenCalledTimes(1);
  });

  it("keeps an unsaved item's primary activation and does not pretend it has a disk path", async () => {
    await host.hide();
    const unsaved = await lumine.workspace.open();
    unsaved.setText("unsaved");
    await host.show();
    await list.selectItem(list.getItems().find((item) => item.paneItem === unsaved));
    expect((await list.runAction("fuzzy-workspace:open-selected-with")).status).toBe("unavailable");
    expect((await list.confirmSelection()).status).toBe("success");
    expect(lumine.workspace.getActivePaneItem()).toBe(unsaved);
  });

  it("resolves chooser, external and reveal keys without a separate pending binding", () => {
    const target = list.getQueryEditor().getElement();
    for (const [keystrokes, command] of [
      ["alt-enter", "fuzzy-workspace:open-selected-with"],
      ["ctrl-alt-enter", "fuzzy-workspace:open-selected-external"],
      ["alt-shift-enter", "fuzzy-workspace:show-selected-in-folder"],
    ])
      expect(lumine.keymaps.findKeyBindings({ target, keystrokes })[0]?.command).toBe(command);
    for (const keystrokes of ["shift-enter", "ctrl-shift-enter"])
      expect(
        lumine.keymaps
          .findKeyBindings({ target, keystrokes })
          .some((binding) => binding.command.startsWith("fuzzy-workspace:")),
      ).toBe(false);
  });
});
