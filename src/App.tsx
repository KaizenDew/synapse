import { useEffect } from 'react';
import { store, useStore } from './core/store';
import { CanvasView } from './ui/CanvasView';
import { TextEditor } from './ui/TextEditor';
import { Inspector } from './ui/Inspector';
import { Hint, Minimap, Toast, Toolbar, Tooltip, TopBar, ZoomBar } from './ui/Chrome';
import { Help, Palette, Timeline } from './ui/Overlays';
import { isTyping, onKeyDown, onKeyUp } from './keys';
import { pasteText } from './actions';
import { boot } from './persist';
import { FollowFrame } from './ui/Room';
import { Views } from './ui/Views';
import { Board } from './ui/Board';
import { TimelineView } from './ui/TimelineView';
import { Discuss } from './ui/Discuss';
import { Templates } from './ui/Templates';

export default function App() {
  const theme = useStore((s) => s.ui.theme);
  const tool = useStore((s) => s.ui.tool);
  const view = useStore((s) => s.ui.view);
  const discuss = useStore((s) => s.ui.discuss);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#07080d' : '#f3f0e8');
    try {
      localStorage.setItem('synapse.theme', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    boot();
    const paste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || store.ui.palette) return;
      const t = e.clipboardData?.getData('text/plain');
      if (t) {
        e.preventDefault();
        pasteText(t);
      }
    };
    const blur = () => {
      // keyup never arrives if the window loses focus mid-press
      onKeyUp(new KeyboardEvent('keyup', { key: ' ' }));
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('paste', paste);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('paste', paste);
      window.removeEventListener('blur', blur);
    };
  }, []);

  return (
    <div className={'app tool-' + tool + ' view-' + view + (discuss ? ' discuss-open' : '')}>
      <CanvasView />
      <FollowFrame />
      <TextEditor />
      <Inspector />
      <Board />
      <TimelineView />
      <Discuss />
      <TopBar />
      <Views />
      <Toolbar />
      <ZoomBar />
      <Minimap />
      <Timeline />
      <Hint />
      <Toast />
      <Palette />
      <Help />
      <Templates />
      <Tooltip />
    </div>
  );
}
