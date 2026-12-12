<h1>
  <img src="./assets/morphui-wordmark-white.svg" alt="morphUI Components" width="240">
</h1>

The source registry for morphUI’s animated Vue components. [Documentation and live demos](https://www.morphui.tech/)

## Components

- **Animated Dialog** morphs a button into a native dialog using Motion for Vue. [Animated Dialog guide](https://www.morphui.tech/docs/components/animated-dialog)
- **Animated Swap** replaces inline text or slot content with a blur or a vertical slide. [Animated Swap guide](https://www.morphui.tech/docs/components/animated-swap)
- **Animated Digits** rolls the digits that change in a localized number. [Animated Digits guide](https://www.morphui.tech/docs/components/animated-digits)

### Animated Dialog positioning

The panel opens at the center of the viewport by default. Set `position="anchored"` on `AnimatedDialog` to expand the panel in place from its trigger. Use `preferred-direction` to pick `left`, `right`, `up`, or `down` when space allows. The default is `auto`. The panel adapts to the visible space and returns to the trigger’s current position when closed. [Anchored dialog example](https://www.morphui.tech/docs/components/animated-dialog#anchored)

## Installation

Run the CLI from the root of your Vue 3.5+ app. It works without Tailwind CSS, PostCSS configuration, or a shadcn-vue `components.json`.

```sh
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-dialog
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-swap
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-digits
```

For Animated Dialog, the CLI installs `motion-v@^2.13.0` and copies `AnimatedButton.ts`, `AnimatedDialog.vue`, and `useAnchoredDialogPosition.ts` into `src/components/morphui/animated-dialog/`.

Animated Swap and Animated Digits use Vue and browser APIs. The CLI copies each component and its helpers into `src/components/morphui/animated-content/`.

Use `--path` if your app keeps components in a different directory.

```sh
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-dialog --path app/components/morphui/animated-dialog
```

For manual installation, run `npm install motion-v@^2.13.0` and copy all three files from [the Animated Dialog source](registry/morphui/animated-dialog/) into the same directory.

## Theming

Set the CSS custom properties on `AnimatedDialog` or an ancestor. The `--animated-dialog-border` token accepts any CSS `border` shorthand value and defaults to `none` in both positions. Pass `class="my-dialog"` to `AnimatedDialog` to use this example.

```css
.my-dialog {
  --animated-dialog-border: 1px solid #d6d3c9;
}
```

Use `--animated-dialog-width` and `--animated-dialog-radius` to adjust the panel dimensions and corners. Use `--animated-dialog-surface`, `--animated-dialog-text`, and `--animated-dialog-backdrop` to customize the colors. [Animated Dialog API reference](https://www.morphui.tech/docs/components/animated-dialog/api#theming)

## Contributing

The component sources live under `registry/morphui/`. Update `registry.json` when adding files or changing dependencies. Run the registry build before opening a pull request.

```sh
npx shadcn-vue@2.9.0 build --output ./dist/r
```

When reporting a bug, include your Vue version, browser, and a minimal reproduction.

## License

The morphUI component source is available under the [MIT License](LICENSE).
