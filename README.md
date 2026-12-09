<h1>
  <img src="./assets/morphui-wordmark-white.svg" alt="morphUI Components" width="240">
</h1>

The source registry for morphUI’s animated Vue components. [Documentation and live demos](https://www.morphui.tech/)

## Animated Dialog

`AnimatedButton` and `AnimatedDialog` morph a button into a native dialog. The components require Vue 3.5+ and use GSAP for the transition. [Animated Dialog guide](https://www.morphui.tech/docs/components/animated-dialog)

Set `position="anchored"` on `AnimatedDialog` to expand the panel from its trigger. The panel adapts to the available space in the viewport. [Anchored dialog example](https://www.morphui.tech/docs/components/animated-dialog#anchored)

## Installation

Run the CLI from the root of your Vue 3.5+ app. It works without Tailwind CSS, PostCSS configuration, or a shadcn-vue `components.json`.

```sh
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-dialog
```

The CLI installs GSAP and copies `AnimatedButton.ts`, `AnimatedDialog.vue`, and `useAnchoredDialogPosition.ts` into `src/components/morphui/animated-dialog/`. Import the components from that folder and edit the source directly in your project.

Use `--path` if your app keeps components in a different directory.

```sh
npx shadcn-vue@2.9.0 add beniciopera/morph-ui/animated-dialog --path app/components/morphui/animated-dialog
```

## Contributing

The component sources live under `registry/morphui/`. Update `registry.json` when adding files or changing dependencies. Run the registry build before opening a pull request.

```sh
npx shadcn-vue@2.9.0 build --output ./dist/r
```

When reporting a bug, include your Vue version, browser, and a minimal reproduction.

## License

The morphUI component source is available under the [MIT License](LICENSE).
