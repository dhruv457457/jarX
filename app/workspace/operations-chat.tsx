"use client";

import { LoadingGlass } from "./loading-glass";
import { ArrowUp } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Address } from "viem";
import type { ChatAnswer } from "../../lib/operations-chat";

const prompts = ["What can I claim?", "Compare settlement routes", "Why is the buyer waiting?", "Show ETH prices"];

type TimedAnswer = ChatAnswer & {answeredAt:number};

export function OperationsChat({owner,vault,position,onDecision,onAnswer}:{owner:Address;vault:Address;position?:string;
  onDecision:(position:string)=>void; onAnswer:(answer:TimedAnswer)=>void}) {
  const history = useRef<HTMLDivElement>(null);
  const inFlight = useRef<AbortController|null>(null);
  const [messages,setMessages] = useState<{question:string;answer:TimedAnswer}[]>([]);
  const [question,setQuestion] = useState("");
  const [pending,setPending] = useState("");
  const [error,setError] = useState("");
  const contextKey = `jarx:rex-context:v1:${owner.toLowerCase()}:${vault.toLowerCase()}`;
  useEffect(()=>()=>inFlight.current?.abort(),[]);
  useEffect(()=>{
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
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
      let prior: unknown = messages.at(-1)?.answer.context;
      try { prior ??= JSON.parse(sessionStorage.getItem(contextKey) ?? "null"); } catch {}
      const response = await fetch("/api/workspace/operations",{
        method:"POST",headers:{"Content-Type":"application/json","X-JarX-Account":owner},
        signal:controller.signal,
        body:JSON.stringify({action:"ask",question:input,prior,position}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!controller.signal.aborted) {
        const answer:TimedAnswer = result.answer;
        try { sessionStorage.setItem(contextKey,JSON.stringify(answer.context)); } catch {}
        setMessages(previous=>[...previous.slice(-19),{question:input,answer}]);
        onAnswer(answer);
      }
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

  return <section className="desk-rex-chat" aria-labelledby="operations-chat-title">
    <div className="desk-chat-heading">
      <img src="/jarx-mark.svg" alt="" width={32} height={32} />
      <div><h2 id="operations-chat-title">Ask Rex</h2><small>Treasury assistant</small></div>
    </div>
    <div className="desk-chat-history" ref={history} role="log" aria-label="Treasury conversation">
      {messages.map(({question: asked, answer}, index)=><div key={index} className="operations-chat-turn">
        <p className="operations-question">{asked}</p>
        <div className="operations-answer"><p>{answer.text}</p>
          {answer.facts?.length ? <ul className="operations-answer-facts">{answer.facts.map(fact=><li key={fact.label}>
            <span>{fact.label}</span><strong>{fact.value}</strong>
          </li>)}</ul> : null}
          <small className="operations-answer-source">{answer.source && answer.source+" · "}
            <time dateTime={new Date(answer.checkedAt ?? answer.answeredAt).toISOString()}>
              {new Date(answer.checkedAt ?? answer.answeredAt).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}
            </time>
          </small>
          {answer.links.map(link => <a key={link.href} className="treasury-link" href={link.href}
            onClick={link.href==="#settlement-comparison" && answer.position ? ()=>onDecision(answer.position!) : undefined}
            target={link.href.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{link.label} ↗</a>)}
        </div>
      </div>)}
      {pending && <div className="operations-chat-turn"><p className="operations-question">{pending}</p><LoadingGlass label="Checking your treasury…" /></div>}
      {error && <p role="alert" className="setup-error">{error}</p>}
    </div>
    <div className="desk-chat-prompts">
      {prompts.map(prompt => <button key={prompt} type="button" disabled={Boolean(pending)}
        onClick={()=>void ask(prompt)}>{prompt}</button>)}
    </div>
    <form className="desk-chat-composer" onSubmit={submit}>
      <label className="desk-sr" htmlFor="operations-question">Ask about your treasury</label>
      <input id="operations-question" value={question} onChange={event => setQuestion(event.target.value)}
        maxLength={240} autoComplete="off" required placeholder="Ask about fees, claims, or a delivery…" />
      <button className="workspace-primary" type="submit" aria-label="Send" disabled={Boolean(pending) || !question.trim()}>
        <ArrowUp size={17} />
      </button>
    </form>
  </section>;
}
