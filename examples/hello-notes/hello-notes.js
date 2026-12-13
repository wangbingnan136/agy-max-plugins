// Window script. It runs only while the plugin is active and talks to the core through __agyModuleBus.
(() => {
  const bus = globalThis.__agyModuleBus;
  if (!bus) return;
  const ID = 'hello-notes';

  // A real component, so React Hooks are safe here. Never call Hooks directly inside a render callback.
  function NotesTab({ kit }) {
    const { R, h, text, env } = kit;
    const conversationId = env.currentState?.()?.conversationId || env.state?.()?.conversationId || '';
    const [note, setNote] = R.useState('');
    const [status, setStatus] = R.useState('');
    R.useEffect(() => {
      if (!conversationId) return undefined;
      let live = true;
      env.request('hello-notes.get', { conversationId }).then(r => { if (live) setNote(r.note || ''); }).catch(e => setStatus(e.message));
      return () => { live = false; };
    }, [conversationId]);
    if (!conversationId) return h('p', { className: 'pt-muted', 'data-testid': 'hello-notes-empty' }, text('先打开一个会话。', 'Open a chat first.'));
    const save = () => env.request('hello-notes.save', { conversationId, note })
      .then(() => setStatus(text('已保存', 'Saved')))
      .catch(e => setStatus(e.message));
    return h('div', { 'data-testid': 'hello-notes-tab' },
      h('textarea', { value: note, rows: 6, style: { width: '100%' }, 'data-testid': 'hello-notes-input', onChange: e => setNote(e.target.value) }),
      h(Uy, { variant: 'secondary', size: 'sm', type: 'button', 'data-testid': 'hello-notes-save', onClick: save }, text('保存', 'Save')),
      status && h('span', { className: 'pt-muted' }, status));
  }

  bus.track(ID, bus.registerTab(ID, {
    id: 'notes',
    order: 900,
    label: '便签',
    hidden: kit => kit.env.options?.().helloNotesTab === false,
    render: kit => kit.h(NotesTab, { kit })
  }));

  bus.track(ID, bus.registerSettingsGroup(ID, {
    id: 'settings',
    order: 900,
    groups: [{
      id: 'main',
      label: '便签',
      render: (kit, ctx) => ctx.settingsSection(ctx.text('会话便签', 'Chat notes'), ctx.h(ctx.TP, null,
        ctx.toggle('helloNotesTab', ctx.text('显示便签页签', 'Show the Notes tab'), ctx.text('在 Max 页面里加一个便签页签。', 'Adds a Notes tab to the Max page.')),
        ctx.toggle('helloNotesShortAnswers', ctx.text('让 Agent 回答更简短', 'Ask for shorter answers'), ctx.text('开启后写入一条规则，让 Agent 先给结论。', 'Adds a rule that asks the agent to lead with the answer.'))))
    }]
  }));
})();
