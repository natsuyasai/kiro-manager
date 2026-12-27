// ブラウザーがアプリとしてインストールする時に読む、名前とアイコン。
import type { Mode } from './address.ts';

const KIND: Record<Mode, string> = { data: '', sample: '（サンプル）', practice: '（練習）' };

const png = (src: string, size: number, purpose: string): object => ({
  src,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
});

export function manifestOf(mode: Mode): object {
  const name = `Kiroセッション管理${KIND[mode]}`;
  return {
    id: '/',
    name,
    short_name: name,
    description: 'いろいろなフォルダのKiro CLIのセッションを、1つの画面で管理します（非公式）',
    lang: 'ja',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#ffffff',
    // もう開いていれば、新しいウィンドウを増やさずに、それを前に出す
    launch_handler: { client_mode: 'focus-existing' },
    icons: [
      png('/icon-192.png', 192, 'any'),
      png('/icon-512.png', 512, 'any'),
      png('/icon-maskable-512.png', 512, 'maskable'),
    ],
  };
}
