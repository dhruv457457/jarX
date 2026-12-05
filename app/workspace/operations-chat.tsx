"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Address } from "viem";
import type { ChatAnswer } from "../../lib/operations-chat";

const prompts = ["What changed?", "Why is the buyer waiting?", "What can I claim?", "Where is my delivery?"];

export function OperationsChat({owner}:{owner:Address}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const messagesEnd = useRef<HTMLDivElement>(null);
  const inFlight = useRef<AbortController|null>(null);
  const [messages,setMessages] = useState<{question:string;answer:ChatAnswer}[]>([]);
  const [question,setQuestion] = useState("");
  const [pending,setPending] = useState("");
  const [error,setError] = useState("");
  useEffect(()=>()=>inFlight.current?.abort(),[]);
  useEffect(()=>{
    if (dialog.current?.open) messagesEnd.current?.scrollIntoView({block:"nearest"});
  },[messages,pending,error]);

  async function ask(value:string) {
    const input = value.trim();
    if (!input || input.length>240 || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setError("");
    setQuestion("");
    setPending(input);
    try {
      const response = await fetch("/api/workspace/operations",{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        signal:controller.signal,
        body:JSON.stringify({action:"ask",question:input,prior:messages.at(-1)?.answer.topic}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) setMessages(previous=>[...previous.slice(-19),{question:input,answer:result.answer}]);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setQuestion(input);
        setError(failure instanceof Error ? failure.message : "The answer could not load.");
      }
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setPending("");
    }
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void ask(question);
  }

  return <>
    <button type="button" className="workspace-secondary" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
      Ask treasury
    </button>
    <dialog className="operations-chat" ref={dialog} aria-labelledby="operations-chat-title">
      <div className="operations-chat-content">
        <header>
          <div><h2 id="operations-chat-title">Ask treasury</h2><p>Fees, payouts and transfer receipts</p></div>
          <button type="button" className="workspace-secondary" aria-label="Close treasury chat"
            onClick={()=>dialog.current?.close()}>Close</button>
        </header>
        <div className="operations-chat-history" role="log" aria-label="Treasury conversation">
          {!messages.length && !pending && <div className="operations-prompts">
            {prompts.map(prompt=><button key={prompt} type="button" onClick={()=>void ask(prompt)}>{prompt}</button>)}
          </div>}
          {messages.map(({question,answer},index)=><div key={index} className="operations-chat-turn">
            <p className="operations-question">{question}</p>
            <div className="operations-answer"><p>{answer.text}</p>
              <small className="operations-answer-source">{answer.routedBy === "openrouter" ? "OpenRouter · verified data" : "JarX records and feeds"}</small>
              {answer.links.map(link=><a key={link.href} className="treasury-link" href={link.href}
                onClick={()=>{if (link.href.startsWith("#")) dialog.current?.close();}}
                target={link.href.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{link.label} ↗</a>)}
            </div>
          </div>)}
          {pending && <div className="operations-chat-turn"><p className="operations-question">{pending}</p><p role="status">Checking your treasury…</p></div>}
          {error && <p role="alert" className="setup-error">{error}</p>}
          <div ref={messagesEnd} />
        </div>
        <form onSubmit={submit}>
          <label htmlFor="operations-question">Ask about your treasury</label>
          <div className="operations-chat-send">
            <input id="operations-question" value={question} onChange={event=>setQuestion(event.target.value)}
              maxLength={240} required placeholder="What’s available to claim?" />
            <button className="workspace-primary" type="submit" disabled={Boolean(pending) || !question.trim()}>Send</button>
          </div>
        </form>
      </div>
    </dialog>
  </>;
}
