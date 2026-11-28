// studio playblast: a scene or some frames drawn fast as a draft, with sound, on loop, and a still strip of the acting.
import { defineCommand } from 'citty';
import { checkedCommandOutFlag } from '../command-flags.ts';
import { openStudioRenderSession, renderWorkersArg, studioProjectArg } from '../project-arg.ts';

export default defineCommand({
  meta: {
    name: 'playblast',
    description: 'Play a scene or frames at speed as a fast draft, and write a still strip of its acting.',
    about: "The review loop for acting: a few seconds for a shot, and nothing waits for the GPU, since it draws on the CPU (Chrome's SwiftShader).\n\nThe video: the slice at half the video's size, every frame drawn, one exposure each (no motion blur, depth of field or soft shadows), with its music, sound and cards, captions on. Paint doesn't draw on the CPU, so a painted shot fails; render it with `studio render --frames`. On a terminal it plays on loop in ffplay (q quits); --no-play only writes it.\n\nThe strip, beside it as <name>.strip.png: for each actor a three.js scene marks (markActingActor, markActingPart from #studio), an onion skin of every exposure (each run of frames holding one drawing) with its tracked parts' trails, then a tile per exposure: its drawing over the one before, the frames it holds, the score rows behind it, and a ring on any part its findings name: red where a check failed, amber where an in-between only strained. A slice marking no actor writes no strip, and says so.\n\nPrints the video, then the strip.",
  },
  args: {
    project: studioProjectArg,
    scene: { type: 'string', valueHint: 'home', description: 'Play this scene, its crossfades too' },
    frames: { type: 'string', valueHint: '82:112', description: 'Play these frames (inclusive) instead' },
    out: { type: 'string', valueHint: 'out/wip/playblast/couch.mp4', description: 'The .mp4 to write, relative to the project unless absolute, the strip beside it; out/wip/playblast/scene-<id>.mp4 or frames-<a>-<b>.mp4 unless given' },
    play: { type: 'boolean', default: true, description: 'Play it on loop once written, when on a terminal (--no-play: write it only)' },
    workers: { ...renderWorkersArg, description: 'Browsers drawing at once, each on its own CPU cores: 1 unless given, or the video is short enough that more would only start up' },
  },
  async run({ args }) {
    if (Boolean(args.frames) === Boolean(args.scene)) throw new Error('give --scene or --frames, the slice to play');
    const range = args.frames?.split(':').map(Number);
    if (range && !(range.length === 2 && range.every(Number.isInteger) && range[0] >= 0 && range[1] >= range[0])) {
      throw new Error(`--frames is a first and last frame like 82:112, not ${args.frames}`);
    }
    const { join } = await import('node:path');
    const { resolveStudioProjectWith } = await import('#lib/platform/project/engine/studio-project.ts');
    const project = resolveStudioProjectWith(args.project, 'video.tsx');
    const span = range ? { from: range[0], end: range[1] + 1 } : { scene: args.scene! };
    const named = range ? `frames-${range[0]}-${range[1]}` : `scene-${args.scene}`;
    const video = checkedCommandOutFlag(args.out ?? `out/wip/playblast/${named}.mp4`, { base: project, writes: ['.mp4'], madeIn: join(project, 'out') });
    const strip = video.replace(/\.mp4$/i, '.strip.png');
    const { renderPlayblast } = await import('#lib/output/playblast/engine/playblast.ts');
    const session = await openStudioRenderSession(args.project, { workers: args.workers, device: 'cpu' });
    const started = performance.now();
    const written = await renderPlayblast(session, { span, video, strip });
    console.error(`  drew in ${((performance.now() - started) / 1000).toFixed(1)}s${written.strip ? '' : '; no actor marked, so no strip'}`);
    console.log(written.video);
    if (written.strip) console.log(written.strip);
    if (args.play && process.stdout.isTTY) {
      const { spawn } = await import('node:child_process');
      const player = spawn('ffplay', ['-loop', '0', '-hide_banner', '-loglevel', 'error', '-window_title', named, video], { stdio: 'ignore', detached: true });
      player.on('error', (error) => console.error(`  couldn't play it in ffplay (${error.message}): open the video above`));
      player.unref();
    }
  },
});
