/**
 * Dot Notify Skill — DSH Client Plugin
 *
 * Settings page only.  The summary is now pushed via a DSH tool call
 * (`push_dot_notification`) — no DOM manipulation needed.
 */

window.__ModuleLoader__.load({
  id: '@local/dot-notify-skill',
  factory: function (require) {
    var React = require('react')
    var jsxRuntime = require('react/jsx-runtime')

    function apply(ctx) {
      ctx.effect(function () {
        var sectionDispose = ctx.slots.inject(
          'settings.section',
          function () {
            return ctx.slots.register(
              {
                name: 'settings.section',
                id: 'dot-notify',
                order: 500,
                label: 'Dot Notify',
              },
              function () { return renderSection(ctx) },
            )
          },
        )

        var iconDispose = ctx.slots.inject(
          'settings.section.icon',
          function () {
            return ctx.slots.register(
              {
                name: 'settings.section.icon',
                id: 'dot-notify',
                order: 500,
              },
              function (props) { return renderIcon(props) },
            )
          },
        )

        return function () {
          sectionDispose()
          iconDispose()
        }
      })
    }

    function renderIcon(props) {
      var size = props.size != null ? props.size : 16
      var color = props.active
        ? 'var(--dsw-alias-label-primary)'
        : 'var(--dsw-alias-label-tertiary)'

      return jsxRuntime.jsx('svg', {
        width: size, height: size, viewBox: '0 0 24 24',
        fill: 'none', stroke: color, strokeWidth: 2,
        strokeLinecap: 'round', strokeLinejoin: 'round',
        children: [
          jsxRuntime.jsx('circle', { cx: 12, cy: 6, r: 4, fill: color, stroke: 'none' }),
          jsxRuntime.jsx('path', { d: 'M12 10v4' }),
          jsxRuntime.jsx('path', { d: 'M8 19c0 2.21 1.79 4 4 4s4-1.79 4-4' }),
        ],
      })
    }

    function renderSection(ctx) {
      var form = ctx.configForms.get('dot-notify-skill')
      return jsxRuntime.jsx(DotNotifySettings, { form: form })
    }

    function DotNotifySettings(props) {
      var form = props.form
      var snapshot = React.useSyncExternalStore(
        function (cb) { return form.subscribe(cb) },
        function () { return form.getSnapshot() },
      )

      var busyState = React.useState(false)
      var busy = busyState[0]; var setBusy = busyState[1]
      var resultState = React.useState(null)
      var showResult = resultState[0]; var setShowResult = resultState[1]

      if (snapshot.status === 'loading') {
        return jsxRuntime.jsx('div', { style: { padding: 20 }, children: 'Loading\u2026' })
      }
      if (snapshot.status === 'unavailable') {
        return jsxRuntime.jsx('div', { style: { padding: 20 },
          children: 'Dot Notify plugin is not active.',
        })
      }

      var value = snapshot.value || {}
      var readOnly = !snapshot.writable

      React.useEffect(function () {
        if (!busy) return
        var id = setInterval(function () {
          var snap = form.getSnapshot()
          var r = snap.value && snap.value._testResult
          if (r && typeof r.ok === 'boolean') {
            setBusy(false)
            setShowResult(r)
          }
        }, 300)
        var timeout = setTimeout(function () {
          setBusy(false)
          setShowResult({ ok: false, message: 'Test timed out after 12s.' })
        }, 12000)
        return function () {
          clearInterval(id)
          clearTimeout(timeout)
        }
      }, [busy])

      return jsxRuntime.jsxs('div', { style: sectionStyle, children: [
        jsxRuntime.jsxs(Field, { label: 'Server URL', required: true, children: [
          jsxRuntime.jsx('input', {
            type: 'url', placeholder: 'http://192.168.1.5:1887',
            value: value.server || '', disabled: readOnly || busy,
            style: fieldInputStyle,
            onChange: function (e) { form.set('server', e.target.value) },
          }),
          jsxRuntime.jsx('div', { style: hintStyle,
            children: 'Root URL of quote0_server, e.g. http://192.168.1.5:1887',
          }),
        ] }),
        jsxRuntime.jsxs(Field, { label: 'Device ID (optional)', children: [
          jsxRuntime.jsx('input', {
            type: 'text', placeholder: '(auto)',
            value: value.device_id || '', disabled: readOnly || busy,
            style: fieldInputStyle,
            onChange: function (e) { form.set('device_id', e.target.value || null) },
          }),
          jsxRuntime.jsx('div', { style: hintStyle,
            children: 'Leave empty unless you have multiple Dot devices.',
          }),
        ] }),
        jsxRuntime.jsxs(Field, { label: 'Agent name (optional)', children: [
          jsxRuntime.jsx('input', {
            type: 'text', placeholder: '(session agent)',
            value: value.agent || '', disabled: readOnly || busy,
            style: fieldInputStyle,
            onChange: function (e) { form.set('agent', e.target.value || null) },
          }),
          jsxRuntime.jsx('div', { style: hintStyle,
            children: 'Name shown on the Dot display.',
          }),
        ] }),
        jsxRuntime.jsxs(Field, { label: 'Enabled', children: [
          jsxRuntime.jsxs('label', { style: toggleRowStyle, children: [
            jsxRuntime.jsx('input', {
              type: 'checkbox', checked: value.enabled !== false,
              disabled: readOnly || busy,
              onChange: function (e) { form.set('enabled', e.target.checked) },
              style: { width: 18, height: 18 },
            }),
            jsxRuntime.jsx('span', {
              style: { fontSize: 13, color: 'var(--dsw-alias-label-secondary)' },
              children: value.enabled !== false
                ? 'Push notifications are ON'
                : 'Push notifications are OFF',
            }),
          ] }),
        ] }),
        jsxRuntime.jsxs('div', { style: { marginTop: 4 }, children: [
          jsxRuntime.jsx('button', {
            disabled: busy || !snapshot.writable || !(value.server && value.server.trim()),
            onClick: function () {
              if (busy) return
              setBusy(true)
              setShowResult(null)
              form.set('_testTrigger', Date.now())
            },
            style: testButtonStyle(busy || !snapshot.writable || !(value.server && value.server.trim())),
            children: busy ? 'Testing\u2026' : 'Test Connection',
          }),
          showResult !== null && jsxRuntime.jsx('div', {
            style: {
              marginTop: 8, fontSize: 13,
              color: showResult.ok ? 'var(--dsw-color-green-600)' : 'var(--dsw-color-red-600)',
            },
            children: showResult.message,
          }),
        ] }),
      ] })
    }

    function Field(props) { return jsxRuntime.jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 }, children: [jsxRuntime.jsxs('label', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' }, children: [props.label, props.required && jsxRuntime.jsx('span', { style: { color: 'var(--dsw-color-red-600)', marginLeft: 4 }, children: '*' })] }), props.children] }) }

    var sectionStyle = { maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 16, padding: '4px 0' }
    var fieldInputStyle = { width: '100%', padding: '6px 10px', fontSize: 13, lineHeight: '20px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm, 6px)', background: 'var(--dsw-alias-bg-primary)', color: 'var(--dsw-alias-label-primary)', outline: 'none', boxSizing: 'border-box' }
    var hintStyle = { fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', lineHeight: '18px' }
    var toggleRowStyle = { display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }
    function testButtonStyle(disabled) { return { padding: '8px 18px', fontSize: 13, fontWeight: 600, lineHeight: '20px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm, 6px)', background: 'var(--dsw-alias-interactive-bg)', color: 'var(--dsw-alias-label-primary)', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1 } }

    return { apply: apply, inject: ['configForms', 'slots'] }
  },
})