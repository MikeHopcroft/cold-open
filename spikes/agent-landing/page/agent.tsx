import { useState } from 'react';
import type { ChangeView, RunView } from '../agents.ts';
import type { DraftClient } from '../client.ts';

/** Asks the page's server for something, such as `/undo`. */
export async function ask<T>(action: string, body: object): Promise<T> {
  const response = await fetch(action, { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) throw new Error(await response.text());
  return await response.json() as T;
}

interface AgentProps {
  readonly client: DraftClient;
  readonly draft: string;
  readonly name: string;
  readonly real: boolean;
  readonly scene: string | undefined;
  readonly open: (scene: string) => void;
}

/** What agents are doing in this draft, and have done. Everyone sees the same. */
export function Agent({ client, draft, name, real, scene, open }: AgentProps) {
  const [request, setRequest] = useState('');
  const [model, setModel] = useState(real ? 'real' : 'scripted');
  const send = () => {
    if (!request.trim()) return;
    void ask('/ask', { draft, request: request.trim(), by: name, model, scene });
    setRequest('');
  };
  return (
    <section className="agent" aria-label="Agent">
      <h2>Agent</h2>
      <form onSubmit={(event) => { event.preventDefault(); send(); }}>
        <textarea aria-label="Ask the agent" rows={3} value={request} onChange={(event) => setRequest(event.target.value)}
          placeholder={model === 'real' ? 'Ask for a change, such as “Shorten this scene’s stage directions”' : 'Try “rename Bunbury to Bosworth”'}
          onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} />
        <div className="row">
          {real
            ? (
              <select aria-label="Model" value={model} onChange={(event) => setModel(event.target.value)}>
                <option value="real">Real model, costs tokens</option>
                <option value="scripted">Scripted agent, free</option>
              </select>
            )
            : <strong>Scripted agent</strong>}
          <button type="submit" disabled={!request.trim()}>Ask</button>
        </div>
        {model === 'scripted' && (
          <p className="hint">
            This is a small script, not a model. It understands only “rename X to Y” and “cut the stage directions”.
            {!real && ' To use the real model, stop the page and start it as README.md describes.'}
          </p>
        )}
      </form>
      {[...client.runs].reverse().map((run) => <Run key={run.id} run={run} name={name} open={open} />)}
    </section>
  );
}

function Run({ run, name, open }: { run: RunView; name: string; open: (scene: string) => void }) {
  const [changes, setChanges] = useState<readonly ChangeView[]>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** One thing at a time, so that a double click does nothing twice. */
  const act = async (action: string, body: object = {}) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await ask(action, { run: run.id, by: name, ...body });
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const active = run.status === 'working' || run.status === 'checking';
  const landed = run.status === 'landed' || run.status === 'undone';
  return (
    <article className={`run ${run.status}`} aria-label={run.request}>
      <p className="request"><small>{run.by} asked the {run.model === 'real' ? 'real model' : 'scripted agent'}:</small> {run.request}</p>
      {active && (
        <p className="row" role="status">
          <span className="spinner" />
          <span>{run.status === 'checking' ? 'Checking its work against what was written meanwhile' : run.doing}…</span>
          <button disabled={busy} onClick={() => void act('/stop')}>Stop</button>
        </p>
      )}
      {run.status === 'stopped' && <p>Stopped. Nothing was changed.</p>}
      {run.status === 'failed' && <p>This did not work, and nothing was changed. {run.answer}</p>}
      {(landed || run.status === 'answered') && <p>{run.answer}</p>}
      {landed && (
        <p className="row">
          <strong>{run.status === 'undone' ? 'Undone.' : `Changed ${run.changes} ${run.changes === 1 ? 'thing' : 'things'}.`}</strong>
          <button onClick={() => { if (changes) setChanges(undefined); else void ask<ChangeView[]>('/changes', { run: run.id }).then(setChanges); }}>{changes ? 'Hide' : 'View'}</button>
          <button disabled={busy} onClick={() => void act('/undo', { redo: run.status === 'undone' })}>{run.status === 'undone' ? 'Redo' : 'Undo'}</button>
        </p>
      )}
      {run.questions.length > 0 && (
        <div className="questions" role="alert">
          <strong>{run.questions.length === 1 ? '1 thing needs a look' : `${run.questions.length} things need a look`}</strong>
          {run.questions.map((question, index) => (
            <div key={index} className="question">
              <p>{question.message}</p>
              {question.parts?.map((part, at) => (
                <p key={at}><small>Now:</small> {part.kept || '(nothing)'}<br /><small>Instead:</small> {part.other || '(nothing)'}</p>
              ))}
              {question.text && <button disabled={busy} onClick={() => void act('/choose', { landing: question.landing, text: question.text })}>Use the other version</button>}
            </div>
          ))}
          <button disabled={busy} onClick={() => void act('/dismiss')}>All fine</button>
        </div>
      )}
      {problem && <p className="problem">{problem}</p>}
      {changes?.map((change, index) => (
        <div key={index} className="change">
          <div className="row">
            <span>
              {change.scene ? <button className="link" onClick={() => open(change.scene!)}>{change.where}</button> : change.where}
              {change.what && <> <small>{change.what}</small></>}
            </span>
            {change.text && run.status === 'landed' && <button disabled={busy} onClick={() => void act('/undo', { text: change.text })}>Undo this</button>}
          </div>
          {change.parts?.map((part, at) => (
            <p key={at} className="words">…{part.before}<del>{part.removed}</del><ins>{part.added}</ins>{part.after}…</p>
          ))}
        </div>
      ))}
      {run.tokens ? <small>{run.tokens.toLocaleString()} tokens</small> : null}
    </article>
  );
}
