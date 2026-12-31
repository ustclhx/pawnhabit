import type { ReactNode } from 'react'
import { ENGINE_RELEASE } from '../engine/release.ts'
import { ChessPageFrame } from '../page-frame.tsx'
import packages from './browser-packages.json'
import gpl from './gpl-3.0.txt?raw'

const size = (bytes: number) => `${bytes.toLocaleString('en-US')} bytes`

export function LicensesPage() {
  const { script, wasm, source } = ENGINE_RELEASE
  return (
    <ChessPageFrame
      page="licenses"
      intro="The chess engine on this site is Stockfish 19, free software under the GNU General Public License, version 3 (GPLv3). You can download its complete source code below, free of charge. The chess pieces are in the public domain."
    >
      <Block title="Stockfish chess engine">
        <dl className="grid gap-3 text-body sm:grid-cols-4">
          <Row name="Version">
            {ENGINE_RELEASE.name} ({ENGINE_RELEASE.build})
          </Row>
          <Row name="License">
            GPLv3. <a href="#gpl">Read the full text</a> or{' '}
            <a href={ENGINE_RELEASE.licenseUrl}>open it as a file</a>.
          </Row>
          <Row name="Copyright">
            Stockfish.js: © 2026 Chess.com, LLC. Stockfish: © T. Romstad, M. Costalba, J. Kiiski, G.
            Linscott and <a href={ENGINE_RELEASE.authorsUrl}>other contributors</a>. Neural network
            by Chris Bao (sscg13).
          </Row>
          <Row name="Changes">None. These are the original release files.</Row>
          <Row name="Files">
            <a href={script.url}>stockfish-19-lite-single.js</a>, {size(script.bytes)}
            <Hash value={script.sha256} />
            <a href={wasm.url}>stockfish-19-lite-single.wasm</a>, {size(wasm.bytes)}
            <Hash value={wasm.sha256} />
          </Row>
          <Row name="Complete source code">
            <a href={source.url} download>
              Download stockfish.js-19.0.2-source.tar.gz
            </a>
            , {size(source.bytes)}. It contains the source, the build script, and the neural network
            file {ENGINE_RELEASE.network}. Building it needs Emscripten 6.0.9.
            <Hash value={source.sha256} />
          </Row>
          <Row name="Original project">
            <a href={ENGINE_RELEASE.upstream}>Stockfish.js 19.0.2 on GitHub</a>, commit{' '}
            <code className="break-all">{ENGINE_RELEASE.commit}</code>
          </Row>
        </dl>
        <p className="max-w-3xl text-body text-muted-foreground">
          The engine comes with no warranty. It runs as a separate program in its own browser worker
          and exchanges only plain text commands with this site.
        </p>
      </Block>
      <Block title="Chess pieces">
        <p className="max-w-3xl text-body">
          The pieces are the{' '}
          <a href="https://github.com/kmar/chess_svg_piece_sets">livius set by Martin Sedlák</a>, an
          original design. License: Public Domain. The author gives up all copyright in the pieces
          with a <a href="/licenses/livius-public-domain.txt">public domain dedication</a> and
          allows free use, including in commercial programs. The files are unchanged.
        </p>
      </Block>
      <Block title="Board and chess rules">
        <ul className="grid max-w-3xl list-disc gap-2 pl-6 text-body">
          <li>
            <a href="https://github.com/Clariity/react-chessboard">react-chessboard 5.12.4</a>, MIT
            License, © 2022 Ryan Gregory. The piece artwork that comes with the package is removed
            and not used here.
          </li>
          <li>
            <a href="https://github.com/jhlywa/chess.js">chess.js 1.4.0</a>, BSD 2-Clause License, ©
            2025 Jeff Hlywa.
          </li>
        </ul>
      </Block>
      <Block title="All packages sent to your browser">
        <p className="max-w-3xl text-body">
          <a href="/licenses/third-party-notices.txt">
            Read the full license text of every package
          </a>
          .
        </p>
        <ul className="columns-1 gap-8 text-caption text-muted-foreground sm:columns-2 lg:columns-3">
          {packages.map(({ name, version, license }) => (
            <li key={`${name}@${version}`} className="break-words">
              {name} {version}, {license}
            </li>
          ))}
        </ul>
      </Block>
      <section id="gpl" aria-labelledby="gpl-title" className="grid gap-4">
        <h2 id="gpl-title" className="font-semibold text-heading">
          GNU General Public License, version 3
        </h2>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg border bg-card p-4 text-caption">
          {gpl}
        </pre>
      </section>
    </ChessPageFrame>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  // 许可与源码文件不进搜索结果，但必须能下载：标成操作区，链接图检查不把它们当正文链接
  return (
    <section
      data-link-zone="action"
      className="grid gap-4 [&_a]:underline [&_a]:underline-offset-4"
    >
      <h2 className="font-semibold text-heading">{title}</h2>
      {children}
    </section>
  )
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-medium">{name}</dt>
      <dd className="min-w-0 sm:col-span-3">{children}</dd>
    </>
  )
}

function Hash({ value }: { value: string }) {
  return (
    <span className="block break-all text-caption text-muted-foreground">SHA-256: {value}</span>
  )
}
