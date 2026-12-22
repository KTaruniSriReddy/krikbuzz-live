import { useEffect, useRef, useState } from 'react';
import { Lock, MessagesSquare, Send, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { avatarTone, initials, timeShort } from '../lib/format.js';

const CHEERS = ['Let’s go, India! 🏏', 'What an over! 🔥', 'Cricket at its best 🏏'];
const CHAT_WINDOW_SECONDS = 10;

export function ChatPanel({
  match,
  chat,
  chatStatus,
  user,
  token,
  online,
  onSignIn,
  onMessageAdded
}) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const listRef = useRef(null);
  const stickRef = useRef(true);
  const inputRef = useRef(null);

  useEffect(() => {
    const element = listRef.current;
    if (!element) return;
    if (stickRef.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [chat, chatStatus]);

  useEffect(() => {
    if (chatStatus === 'ready' && chat.length > 0) {
      const element = listRef.current;
      if (element) {
        element.scrollTop = element.scrollHeight;
        stickRef.current = true;
      }
    }
  }, [chatStatus]);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  function handleScroll() {
    const element = listRef.current;
    if (!element) return;
    stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 90;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const value = text.trim();
    if (!value || submitting || cooldown > 0) return;
    if (!user) {
      onSignIn('Sign in to join the fan stand.');
      return;
    }

    setSubmitting(true);
    setError('');
    stickRef.current = true;
    try {
      const response = await api(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token,
        body: { text: value }
      });
      onMessageAdded(response.message);
      setText('');
    } catch (requestError) {
      if (requestError?.status === 429) {
        const wait = Number(requestError.payload?.retryAfter) || 5;
        setCooldown(wait);
        setError(requestError.message || 'You are buzzing too fast. Try again in a few seconds.');
      } else if (requestError?.status === 422) {
        setError(requestError.message || 'AI moderation blocked that message. Please keep it respectful.');
      } else if (requestError?.status === 401) {
        setError('Your session expired. Sign in again to chat.');
      } else {
        setError(requestError?.message || 'Your message did not send. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function useCheer(cheer) {
    setText(cheer);
    setError('');
    inputRef.current?.focus();
  }

  return (
    <div className="card chat-card">
      <header className="card-head chat-head">
        <div>
          <p className="eyebrow lime">
            <MessagesSquare size={13} aria-hidden="true" /> Fan stand
          </p>
          <h2>Match chat</h2>
          <p className="card-sub">The live room for every fan. Keep it fun, keep it kind.</p>
        </div>
        <span className="shield-chip" title="Every message passes AI moderation">
          <ShieldCheck size={14} aria-hidden="true" /> AI Shield
        </span>
      </header>

      <div className="chat-room-bar">
        <span>
          <span className="live-dot" aria-hidden="true" />
          {online > 0 ? `${online} fan${online === 1 ? '' : 's'} in the room` : 'Live fan room'}
        </span>
        <span>5 messages / 10s</span>
      </div>

      <div
        className="chat-list scroll-area"
        ref={listRef}
        onScroll={handleScroll}
        tabIndex={0}
        aria-label="Fan chat messages"
      >
        {chatStatus === 'loading' && chat.length === 0 ? (
          <div className="chat-skeleton" aria-label="Loading chat">
            <div className="skeleton skeleton-chat" />
            <div className="skeleton skeleton-chat short" />
            <div className="skeleton skeleton-chat" />
          </div>
        ) : null}

        {chatStatus === 'error' && chat.length === 0 ? (
          <div className="empty-state chat-empty">
            <div className="empty-icon" aria-hidden="true">
              <MessagesSquare size={22} />
            </div>
            <h3>Chat is taking a breather.</h3>
            <p>New messages will still appear here live as soon as fans start talking.</p>
          </div>
        ) : null}

        {chatStatus === 'ready' && chat.length === 0 ? (
          <div className="empty-state chat-empty">
            <div className="empty-icon" aria-hidden="true">
              <MessagesSquare size={22} />
            </div>
            <h3>The stands are quiet… for now.</h3>
            <p>Start the chant and get the fan stand buzzing.</p>
            <div className="cheer-row">
              {CHEERS.map((cheer) => (
                <button key={cheer} type="button" className="cheer-chip" onClick={() => useCheer(cheer)}>
                  {cheer}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {chat.map((message) => {
          const own = Boolean(user && message.userId === user.id);
          const tone = avatarTone(message.userName);
          return (
            <div key={message.id} className={`chat-row ${own ? 'own' : ''}`}>
              {!own ? (
                <span className={`avatar ${tone}`} aria-hidden="true">
                  {initials(message.userName)}
                </span>
              ) : null}
              <div className="chat-content">
                <div className="chat-meta">
                  <span className="chat-name">
                    {own ? 'You' : message.userName}
                    {message.userRole === 'admin' ? <span className="role-tag">Admin</span> : null}
                  </span>
                  <time dateTime={message.createdAt}>{timeShort(message.createdAt)}</time>
                </div>
                <div className="chat-bubble">{message.text}</div>
              </div>
              {own ? (
                <span className={`avatar ${tone}`} aria-hidden="true">
                  {initials(user.name)}
                </span>
              ) : null}
            </div>
          );
        })}
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {chat.length ? `${chat[chat.length - 1].userName}: ${chat[chat.length - 1].text}` : ''}
        </div>
      </div>

      {!user ? (
        <div className="chat-locked">
          <span className="chat-locked-icon" aria-hidden="true">
            <Lock size={18} />
          </span>
          <div>
            <strong>Want a seat in the stand?</strong>
            <p>Sign in to send messages. It takes one tap with the demo fan account.</p>
          </div>
          <button
            type="button"
            className="button button-lime button-small"
            onClick={() => onSignIn('Sign in to join the fan stand.')}
          >
            Sign in to chat
          </button>
        </div>
      ) : (
        <form className="chat-form" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="chat-input">
            Message the fan stand
          </label>
          <div className="chat-input-wrap">
            <input
              id="chat-input"
              ref={inputRef}
              type="text"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (error) setError('');
              }}
              placeholder={cooldown > 0 ? `Cooling down · ${cooldown}s` : 'Say something to the stand…'}
              maxLength={280}
              autoComplete="off"
              enterKeyHint="send"
              disabled={submitting || cooldown > 0}
            />
            <button
              type="submit"
              className="chat-send"
              aria-label="Send message"
              disabled={!text.trim() || submitting || cooldown > 0}
            >
              {submitting ? <span className="mini-spinner" aria-hidden="true" /> : <Send size={17} />}
            </button>
          </div>
          <div className="chat-form-foot">
            <span>{text.length}/280</span>
            <span>
              <ShieldCheck size={12} aria-hidden="true" /> AI moderation on · {CHAT_WINDOW_SECONDS}s window
            </span>
          </div>
          {error ? (
            <p className="form-error chat-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
