# fuzzy-workspace

Quickly find and focus any open item across the workspace.

Fork of [pulsar-edit/pulsar](https://github.com/pulsar-edit/pulsar) (`packages/fuzzy-finder`).

## Features

- **Fast fuzzy search**: ranks open items by match quality with a smart scoring algorithm.
- **Full workspace coverage**: lists every open pane item in the workspace center and the left, right, and bottom docks.
- **Focus on confirm**: reveals an item's dock if hidden, activates its pane, and focuses it.
- **Recently used first**: keeps the items you acted on at the top of the unfiltered list, ruled off from the rest.
- **Item actions**: closes an item or copies its path without leaving the keyboard.
- **Icons**: shows an icon per item, derived from the item icon name or its file path.

![Switch between files open in the workspace.](.github/demo.png)

## Installation

To install `fuzzy-workspace` search for it in the Install pane of the Lumine settings, or run the command `lumine --install lumine-code/fuzzy-workspace`.

## Commands

Commands available in `lumine-workspace`:

- `fuzzy-workspace:toggle`: toggle the fuzzy workspace panel,
- `fuzzy-workspace:clear-recent`: forget the recently used items.

Commands available in `.fuzzy-workspace`:

- `fuzzy-workspace:focus-selected-item`: focus the selected item, revealing its dock and pane,
- `fuzzy-workspace:open-selected-with`: choose an opener for the selected saved local file,
- `fuzzy-workspace:open-selected-external`: open that file in its external application,
- `fuzzy-workspace:show-selected-in-folder`: reveal that file in the system file manager,
- `fuzzy-workspace:close-selected-item`: close the selected item without leaving the list,
- `fuzzy-workspace:copy-selected-path`: copy the path of the selected item,
- `fuzzy-workspace:query-selection`: use the editor selection as the query,
- `fuzzy-workspace:remove-from-recent`: drop the selected item from the recent section, offered only while a recent one is selected.

Item actions use the item's current path and pane, even if it moved or was saved under another name after the list opened. A changed path is also used when storing its recent entry.

## Customization

Resize the results panel by adding CSS to your `styles.css`:

```css
.fuzzy-workspace {
  font-size: 14px;
  .list-group {
    max-height: 20em;
  }
}
```

## Services

- `background-tips.provider`: provided to explain how to jump to an open workspace item.
- `launcher`: consumed to choose an opener for the selected saved file.
- `open-external`: consumed to open the selected saved file externally or reveal it in the system file manager.

## Contributing

Got ideas to make this package better, found a bug, or want to help add new features? Just drop your thoughts on GitHub. Any feedback is welcome!
