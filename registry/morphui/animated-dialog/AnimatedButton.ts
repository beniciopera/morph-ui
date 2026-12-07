import { Comment, cloneVNode, defineComponent, mergeProps, type SlotsType, type VNode } from 'vue'

export default defineComponent({
  name: 'AnimatedButton',
  inheritAttrs: false,
  props: {
    id: { type: String, required: true },
    dialogId: { type: String, required: true },
    open: { type: Boolean, required: true },
  },
  emits: { 'update:open': (_open: boolean) => true },
  slots: Object as SlotsType<{ default: () => VNode[] }>,
  setup(props, { attrs, emit, slots }) {
    function activate(event: MouseEvent) {
      const trigger = event.currentTarget
      if (event.defaultPrevented || props.open || !(trigger instanceof HTMLElement)) return
      if (trigger.matches(':disabled, [aria-disabled="true"]')) return

      trigger.focus({ preventScroll: true })
      emit('update:open', true)
    }

    return () => {
      const children = slots.default?.().filter(child => child.type !== Comment) ?? []
      if (children.length !== 1) return children

      const [button] = children
      return cloneVNode(button, mergeProps(attrs, {
        id: props.id,
        type: button.props?.type ?? attrs.type ?? 'button',
        'aria-haspopup': 'dialog',
        'aria-controls': props.dialogId,
        'data-animated-button': '',
        onClick: activate,
      }))
    }
  },
})
