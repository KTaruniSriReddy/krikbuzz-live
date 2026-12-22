import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Mic, RefreshCw, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../lib/api.js';

const SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the run rate?',
  'How many runs in the last over?',
  'Who is bowling best?'
];

export function AskPanel({ match, token }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);
  const idRef = useRef(0);

  const voiceSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    const element = logRef.current;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages, loading, error]);

  useEffect(
    () => () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // ignore
      }
    },
    []
  );

  function nextId() {
    idRef.current += 1;
    return `ask-${idRef.current}`;
  }

  async function ask(rawText, { appendUser = true } = {}) {
    const question = String(rawText || '').trim();
    if (!question || loading) return;

    setError(null);
    setVoiceError('');
    if (appendUser) {
      setMessages((previous) => [...previous, { id: nextId(), role: 'user', text: question }]);
    }
    setInput('');
    setLoading(true);

    try {
      const response = await api(`/api/matches/${match.id}/ask`, {
        method: 'POST',
        token: token || undefined,
        body: { question }
      });
      setMessages((previous) => [
        ...previous,
        {
          id: nextId(),
          role: 'assistant',
          text: response.answer,
          source: response.source
        }
      ]);
    } catch (requestError) {
      setError({
        message: requestError?.message || 'The assistant could not answer that. Please try again.',
        question
      });
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    ask(input);
  }

  function handleSuggestion(suggestion) {
    if (loading) return;
    ask(suggestion);
  }

  function retry() {
    if (!error?.question || loading) return;
    const question = error.question;
    setError(null);
    ask(question, { appendUser: false });
  }

  function stopVoice() {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
  }

  function startVoice() {
    if (listening) {
      stopVoice();
      return;
    }
    if (loading) return;

    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) {
      setVoiceError('Voice input is not supported in this browser. Please type your question.');
      return;
    }

    try {
      const recognition = new Speech();
      recognition.lang = 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() || '';
        setListening(false);
        if (transcript) {
          setInput(transcript);
          ask(transcript);
        }
      };
      recognition.onerror = (event) => {
        setListening(false);
        if (event.error !== 'aborted' && event.error !== 'no-speech') {
          setVoiceError('Voice input did not work. Please type your question instead.');
        }
      };
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
      setVoiceError('');
    } catch {
      setListening(false);
      setVoiceError('Voice input is not available right now. Please type your question.');
    }
  }

  const aiLabel = match.ai?.enabled
    ? `${match.ai.label} · grounded`
    : 'Match-data engine · grounded';

  return (
    <section className="card ask-card" aria-labelledby="ask-title">
      <div className="ask-stamp" aria-hidden="true">
        <Sparkles size={13} /> Grounded in the scorebook
      </div>

      <header className="ask-head">
        <div>
          <p className="eyebrow dark">
            <Sparkles size={13} aria-hidden="true" /> Ask the match
          </p>
          <h2 id="ask-title">Straight answers. No guesses.</h2>
          <p className="ask-sub">
            I read every stored ball before I answer. If the data can’t answer it, I’ll say so.
          </p>
        </div>
        <span className="ai-mode-chip">
          <span className="ai-mode-dot" aria-hidden="true" />
          {aiLabel}
        </span>
      </header>

      <div
        className={`ask-log ${messages.length === 0 && !loading ? 'is-empty' : ''}`}
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Ask the match conversation"
      >
        {messages.length === 0 && !loading ? (
          <div className="ask-empty">
            <div className="ask-orb" aria-hidden="true">
              <Sparkles size={22} />
            </div>
            <h3>Ask anything about this match.</h3>
            <p>Try one of these, or type your own question below.</p>
            <div className="ask-suggestions">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="ask-suggestion"
                  onClick={() => handleSuggestion(suggestion)}
                >
                  {suggestion}
                  <ArrowUpRight size={14} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((message) => (
          <div key={message.id} className={`ask-msg ${message.role}`}>
            {message.role === 'assistant' ? (
              <span className="ask-msg-avatar" aria-hidden="true">
                <Sparkles size={14} />
              </span>
            ) : null}
            <div className="ask-msg-content">
              <div className="ask-bubble">
                <span className="sr-only">{message.role === 'assistant' ? 'Match assistant: ' : 'You asked: '}</span>
                {message.text}
              </div>
              {message.role === 'assistant' ? (
                <span className="grounded-chip">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {message.source === 'ai' ? 'AI · checked against stored match data' : 'Checked against stored match data'}
                </span>
              ) : null}
            </div>
          </div>
        ))}

        {loading ? (
          <div className="ask-msg assistant is-loading">
            <span className="ask-msg-avatar" aria-hidden="true">
              <Sparkles size={14} />
            </span>
            <div className="ask-bubble ask-typing" role="status">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              Checking the scorebook…
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="ask-error" role="alert">
            <span>{error.message}</span>
            <button type="button" onClick={retry}>
              <RefreshCw size={13} aria-hidden="true" /> Retry
            </button>
          </div>
        ) : null}
      </div>

      <form className="ask-form" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="ask-input">
          Ask a question about this match
        </label>
        <div className="ask-input-wrap">
          <input
            id="ask-input"
            ref={inputRef}
            type="text"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={listening ? 'Listening… speak now' : 'Ask about the match…'}
            maxLength={500}
            autoComplete="off"
            disabled={loading}
            enterKeyHint="send"
          />
          {voiceSupported ? (
            <button
              type="button"
              className={`ask-mic ${listening ? 'is-listening' : ''}`}
              onClick={startVoice}
              disabled={loading}
              aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
              aria-pressed={listening}
              title={listening ? 'Stop listening' : 'Ask by voice'}
            >
              <Mic size={17} />
            </button>
          ) : null}
          <button
            type="submit"
            className="ask-send"
            disabled={!input.trim() || loading}
            aria-label="Send question"
          >
            <Send size={17} />
          </button>
        </div>
        {voiceError ? (
          <p className="voice-error" role="alert">
            {voiceError}
          </p>
        ) : null}
        <p className="ask-footnote">
          Every answer comes from stored balls, player figures and picks. Numbers are never invented.
        </p>
      </form>
    </section>
  );
}
