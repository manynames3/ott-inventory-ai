"use client";

import { FormEvent, useState } from "react";
import { ArrowUpRight, LoaderCircle, Send, Sparkles } from "lucide-react";

import { DataTable } from "@/components/data-table";
import { apiPost, IS_DEMO_MODE, QueryResponse } from "@/lib/api";

const examples = [
  "Who needs another order right now?",
  "Which SKUs will stock out in the next 30 days?",
  "Which inventory expires soon?",
  "What should we reorder this week?"
];
const MAX_QUESTION_LENGTH = 500;

function aiModeLabel(result: QueryResponse): string {
  if (result.ai_status === "llm_augmented") return "AI reasoning active";
  if (IS_DEMO_MODE || result.ai_status?.startsWith("demo")) return "Demo rule-based answers";
  if (result.ai_status?.includes("fallback")) return "Rule-based answer";
  return "Safe query mode";
}

function aiSourceLabel(result: QueryResponse): string {
  if (result.ai_status === "llm_augmented" && result.ai?.provider) {
    return `${result.ai.provider} ${result.ai.model}`;
  }
  if (IS_DEMO_MODE || result.ai_status?.startsWith("demo")) {
    return "No live model call in public demo";
  }
  if (result.ai?.configured === false) {
    return "Using inventory records only";
  }
  return "Inventory records";
}

export default function QueryPage() {
  const [question, setQuestion] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [result, setResult] = useState<QueryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedQuestion = question.trim();
    if (!normalizedQuestion) {
      setError("Enter a question about inventory, demand, customers, or replenishment.");
      return;
    }
    if (loading) return;
    setSubmitted(normalizedQuestion);
    setResult(null);
    setLoading(true);
    setError(null);
    try {
      const response = await apiPost<QueryResponse>("/api/query", { question: normalizedQuestion });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Query failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Ask StockSense</h1>
          <p>Ask about inventory, demand, customers, and replenishment.</p>
        </div>
      </header>

      <section className="ask-workspace">
        <form onSubmit={submit} aria-busy={loading}>
          <label htmlFor="question"><Sparkles size={18} /> Your question</label>
          <textarea
            id="question"
            placeholder="Which products need attention this week?"
            className="textarea"
            value={question}
            onChange={(event) => {
              setQuestion(event.target.value);
              if (error) setError(null);
            }}
            rows={3}
            maxLength={MAX_QUESTION_LENGTH}
            aria-describedby="question-help"
            required
          />
          <div className="field-meta" id="question-help">
            <span>{question.length}/{MAX_QUESTION_LENGTH}</span>
            <button className="button" type="submit" disabled={loading || !question.trim()}>
              {loading ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}
              {loading ? "Checking inventory..." : "Ask StockSense"}
            </button>
          </div>
        </form>
        {!result && !loading && (
          <div className="ask-suggestions">
            {examples.map(example => (
              <button key={example} type="button" onClick={() => {
                setQuestion(example);
                setError(null);
                document.getElementById("question")?.focus();
              }}>
                {example} <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        )}
      </section>

      {error ? (
        <section className="panel">
          <div className="message error" role="alert">{error}</div>
        </section>
      ) : null}

      {result ? (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 aria-live="polite">{submitted}</h2>
              <p>{result.template.replaceAll("_", " ")}</p>
            </div>
          </div>
          <div className="ai-status-row">
            <span className={result.ai_status === "llm_augmented" ? "ai-status-active" : "ai-status-fallback"}>
              {aiModeLabel(result)}
            </span>
            <span>{aiSourceLabel(result)}</span>
            <span>{result.safe_query_mode.replaceAll("_", " ")}</span>
          </div>
          <p>{result.explanation}</p>
          {result.action_summary?.length ? (
            <div className="answer-summary">
              {result.action_summary.map((item) => (
                <div key={item}>{item}</div>
              ))}
            </div>
          ) : null}
          {result.ai_confidence_note || result.ai_risk_notes?.length ? (
            <div className="ai-notes">
              {result.ai_confidence_note ? (
                <div>
                  <span>AI confidence</span>
                  <p>{result.ai_confidence_note}</p>
                </div>
              ) : null}
              {result.ai_risk_notes?.length ? (
                <div>
                  <span>Planner review notes</span>
                  <ul>
                    {result.ai_risk_notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
          {result.sources?.length ? (
            <div className="source-citations">
              <h3>Sources</h3>
              {result.sources.map((source) => (
                <div className="source-citation-card" key={source.source_id}>
                  <span>{source.source_id.replaceAll("_", " ")}</span>
                  <p>{source.description}</p>
                  <small>
                    {source.row_count.toLocaleString()} rows · {source.columns.slice(0, 6).join(", ")}
                    {source.columns.length > 6 ? "..." : ""}
                  </small>
                  {source.sample_record_ids?.length ? (
                    <small>Sample records: {source.sample_record_ids.join(" | ")}</small>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          <DataTable columns={result.columns} rows={result.rows} emptyLabel="No matching rows" />
        </section>
      ) : null}
    </>
  );
}
