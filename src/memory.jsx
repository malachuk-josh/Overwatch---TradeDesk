// The Memory tab in Settings: the twenty questions the desk wants answered, and everything else it has
// noted about you. The server owns the questions and the notes (api/_deskMemory.js).
import React, { useCallback, useEffect, useState } from "react";
import Mic from "lucide-react/dist/esm/icons/mic.mjs";
import X from "lucide-react/dist/esm/icons/x.mjs";
import { talkStore, useTalkState } from "./voice/talkStore.js";

/** Call one of the desk's memory operations. Throws with a message worth showing. */
export async function deskMemory(getToken, op, body) {
  const token = await getToken?.();
  const r = await fetch(`/api/voice?op=${op}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
    keepalive: Boolean(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "The desk's memory couldn't be reached.");
  return data;
}

/** One editable line. Save appears once you've changed it. */
function Line({ id, label, text, placeholder, edit }) {
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  const changed = draft.trim() !== text;
  return (
    <div className="mem-row">
      <textarea id={`mem-${id}`} className="bd-in" rows={1} maxLength={220} value={draft} placeholder={placeholder} aria-label={label} onChange={(e) => setDraft(e.target.value)} />
      {changed && draft.trim() && <button type="button" className="btn btn-sm" onClick={() => edit({ id, text: draft.trim() })}>Save</button>}
      {text && (!changed || !draft.trim()) && (
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Delete: ${text}`} onClick={() => window.confirm(`Forget this?\n\n${text}`) && edit({ id })}><X size={14} /></button>
      )}
    </div>
  );
}

export function MemoryTab({ signedIn, getToken }) {
  const [memory, setMemory] = useState(null);
  const [problem, setProblem] = useState("");
  const load = useCallback(() => deskMemory(getToken, "memory").then(setMemory), [getToken]);
  useEffect(() => {
    if (signedIn) load().catch((e) => setProblem(e.message));
  }, [load, signedIn]);
  // Answers you give out loud fill in here after each reply.
  const { live, status } = useTalkState();
  useEffect(() => {
    if (signedIn && live && status !== "thinking") load().catch(() => { /* what's on screen stays */ });
  }, [load, signedIn, live, status]);
  /** Resolves true once it's saved. */
  const edit = async (body) => {
    setProblem("");
    try {
      await deskMemory(getToken, "memory-edit", body);
      await load();
      return true;
    } catch (e) {
      setProblem(e.message);
      return false;
    }
  };

  if (!signedIn) return <div className="mem"><p>Sign in and the desk will remember how you trade.</p></div>;
  if (!memory) return <div className="mem"><p role="status">{problem || "Loading…"}</p></div>;
  const answered = memory.questions.filter((q) => q.answer).length;
  const groups = memory.groups.filter((g) => g.notes.length);
  return (
    <div className="mem">
      <div className="mem-top">
        <p>All five desk leads read this before they talk to you. The paper trading bots never see it.</p>
        <button type="button" className="btn btn-brass btn-sm" onClick={() => talkStore.ask("Get to know me.", { talk: true })}><Mic size={14} /> Get to know me</button>
      </div>
      {problem && <div className="talk-error" role="alert">{problem}</div>}

      <h3>Twenty questions <span className="mono">{answered} of {memory.questions.length}</span></h3>
      <progress max={memory.questions.length} value={answered} aria-label="Questions answered" />
      <p>Jack works through these as you talk. You can also type an answer yourself.</p>
      {memory.questions.map((q) => (
        <div key={q.id} className="mem-item">
          <label htmlFor={`mem-${q.id}`}>{q.answer && <span className="mem-done" role="img" aria-label="Answered">✓ </span>}{q.question}</label>
          <Line id={q.id} label={q.question} text={q.answer} placeholder="Not answered yet" edit={edit} />
        </div>
      ))}

      <h3>Everything else</h3>
      {!groups.length && <p>Nothing yet. The desk notes what matters after each conversation.</p>}
      {groups.map((g) => (
        <div key={g.topic} className="mem-item">
          <b>{g.label}</b>
          {g.notes.map((n) => <Line key={n.id} id={n.id} label={g.label} text={n.text} edit={edit} />)}
        </div>
      ))}
      <form className="mem-row mem-add" onSubmit={async (e) => {
        e.preventDefault();
        const f = e.currentTarget;
        const text = f.elements.text.value.trim();
        if (text && await edit({ topic: f.elements.topic.value, text })) f.reset();
      }}>
        <select name="topic" className="bd-in" aria-label="Kind of note">{memory.groups.map((g) => <option key={g.topic} value={g.topic}>{g.label}</option>)}</select>
        <input name="text" className="bd-in" maxLength={220} placeholder="Add a note" aria-label="Add a note" />
        <button className="btn btn-sm">Add</button>
      </form>
      {(answered > 0 || groups.length > 0) && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.confirm("Forget everything? This deletes your answers and every note.") && edit({ all: true })}>Forget everything</button>
      )}
    </div>
  );
}
