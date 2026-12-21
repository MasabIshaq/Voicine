import { useState } from 'react';
import {
  ArrowLeft,
  CheckCheck,
  Mic,
  Moon,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Play,
  Search,
  Send,
  Sun,
  Video,
} from 'lucide-react';

interface ChatMessage {
  id: string;
  sender: 'me' | 'them';
  text?: string;
  voiceDuration?: string;
  time: string;
}

interface ChatThread {
  id: string;
  name: string;
  initials: string;
  subtitle: string;
  time: string;
  unread: number;
  isOfficial?: boolean;
  messages: ChatMessage[];
}

interface StatusUpdate {
  id: string;
  name: string;
  initials: string;
  time: string;
  caption: string;
  isOfficial?: boolean;
}

interface CallLog {
  id: string;
  name: string;
  initials: string;
  direction: 'incoming' | 'outgoing';
  kind: 'voice' | 'video';
  time: string;
  duration: string;
}

const LOGO_LIGHT_SRC = '/assets/aistudio/IMG_20261212_163525_1d73ea52.jpg';
const LOGO_DARK_SRC = '/assets/aistudio/IMG_20261212_163534_46743e80.jpg';

const INITIAL_CHATS: ChatThread[] = [
  {
    id: 'go-projects',
    name: 'Go Projects Official',
    initials: 'GP',
    subtitle: 'Voicine v1.1.0 Nandbox APK is live.',
    time: '09:42',
    unread: 2,
    isOfficial: true,
    messages: [
      {
        id: 'm1',
        sender: 'them',
        text: 'Welcome to Voicine v1.1.0 — Nandbox Edition.',
        time: '09:40',
      },
      {
        id: 'm2',
        sender: 'them',
        text: 'Built by Go Projects with a distraction-free black & white WhatsApp UI.',
        time: '09:41',
      },
      {
        id: 'm3',
        sender: 'me',
        text: 'Looks super crisp. Is the APK free for everyone to install?',
        time: '09:41',
      },
      {
        id: 'm4',
        sender: 'them',
        text: 'Yes — free direct APK download for every Android device.',
        time: '09:42',
      },
    ],
  },
  {
    id: 'amira',
    name: 'Amira Hassan',
    initials: 'AH',
    subtitle: 'Voice note (0:14)',
    time: '09:15',
    unread: 0,
    messages: [
      {
        id: 'a1',
        sender: 'them',
        text: 'Just switched to the dark monochrome mode in Voicine.',
        time: '09:12',
      },
      {
        id: 'a2',
        sender: 'them',
        voiceDuration: '0:14',
        time: '09:15',
      },
      {
        id: 'a3',
        sender: 'me',
        text: 'Battery draw feels way lighter too.',
        time: '09:16',
      },
    ],
  },
  {
    id: 'nandbox-guild',
    name: 'Nandbox Build Testers',
    initials: 'NB',
    subtitle: 'Tariq: Checksums verified for 1.1.0',
    time: 'Yesterday',
    unread: 0,
    messages: [
      {
        id: 'n1',
        sender: 'them',
        text: 'Tariq: SHA-256 verified on Android 14 and Android 11.',
        time: 'Yesterday',
      },
      {
        id: 'n2',
        sender: 'me',
        text: 'Ready for public release on the site.',
        time: 'Yesterday',
      },
    ],
  },
  {
    id: 'sara',
    name: 'Sara Noor',
    initials: 'SN',
    subtitle: 'See you at 5 PM for the demo!',
    time: 'Yesterday',
    unread: 0,
    messages: [
      {
        id: 's1',
        sender: 'them',
        text: 'See you at 5 PM for the demo!',
        time: 'Yesterday',
      },
    ],
  },
];

const STATUS_UPDATES: StatusUpdate[] = [
  {
    id: 'st-official',
    name: 'Voicine Channel',
    initials: 'VC',
    time: 'Today, 09:30',
    caption: 'Version 1.1.0 Nandbox Edition — "Your Talk, Our Task". Pure monochrome messaging.',
    isOfficial: true,
  },
  {
    id: 'st-amira',
    name: 'Amira Hassan',
    initials: 'AH',
    time: 'Today, 08:45',
    caption: 'Zero clutter, fast chats, black & white aesthetic.',
  },
  {
    id: 'st-tariq',
    name: 'Tariq Malik',
    initials: 'TM',
    time: 'Yesterday, 21:10',
    caption: 'Testing voice notes on Nandbox Edition.',
  },
];

const CALL_LOGS: CallLog[] = [
  {
    id: 'c1',
    name: 'Amira Hassan',
    initials: 'AH',
    direction: 'incoming',
    kind: 'voice',
    time: 'Today, 08:50',
    duration: '4m 18s',
  },
  {
    id: 'c2',
    name: 'Go Projects Official',
    initials: 'GP',
    direction: 'outgoing',
    kind: 'video',
    time: 'Yesterday, 19:20',
    duration: '12m 04s',
  },
  {
    id: 'c3',
    name: 'Sara Noor',
    initials: 'SN',
    direction: 'outgoing',
    kind: 'voice',
    time: 'Yesterday, 14:05',
    duration: '2m 45s',
  },
];

type PreviewTab = 'chats' | 'status' | 'calls';

export function WhatsAppPreviewPhone() {
  const [darkUi, setDarkUi] = useState(true);
  const [tab, setTab] = useState<PreviewTab>('chats');
  const [chats, setChats] = useState<ChatThread[]>(INITIAL_CHATS);
  const [activeChatId, setActiveChatId] = useState<string | null>('go-projects');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerText, setComposerText] = useState('');
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [activeStatus, setActiveStatus] = useState<StatusUpdate | null>(null);
  const [callBanner, setCallBanner] = useState<string | null>(null);

  const activeChat = chats.find((c) => c.id === activeChatId) ?? null;

  const filteredChats = chats.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      c.subtitle.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  function handleSelectChat(id: string) {
    setActiveChatId(id);
    setChats((prev) => prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
  }

  function handleSendMessage(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = composerText.trim();
    if (!trimmed || !activeChatId) return;

    const now = new Date();
    const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const newMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'me',
      text: trimmed,
      time: timeLabel,
    };

    setChats((prev) =>
      prev.map((c) =>
        c.id === activeChatId
          ? {
              ...c,
              subtitle: trimmed,
              time: timeLabel,
              messages: [...c.messages, newMsg],
            }
          : c,
      ),
    );
    setComposerText('');
  }

  function triggerCallPreview(label: string) {
    setCallBanner(label);
    setTimeout(() => {
      setCallBanner((current) => (current === label ? null : current));
    }, 2400);
  }

  const surfaceBg = darkUi ? 'bg-neutral-950 text-neutral-50' : 'bg-white text-neutral-950';
  const topBarBg = darkUi ? 'bg-neutral-900 border-neutral-800' : 'bg-neutral-950 text-white border-neutral-900';
  const subSurface = darkUi ? 'bg-neutral-900 border-neutral-800' : 'bg-neutral-50 border-neutral-200';
  const mutedText = darkUi ? 'text-neutral-400' : 'text-neutral-500';
  const dividerColor = darkUi ? 'border-neutral-800' : 'border-neutral-200';

  return (
    <div id="preview" className="flex flex-col items-center w-full">
      {/* Interactive Theme & Mode Bar above Phone */}
      <div className="w-full max-w-[380px] flex items-center justify-between mb-3 px-1">
        <span className="text-xs font-medium text-neutral-500">
          Interactive UI Preview · Tap chats or send a message
        </span>
        <div
          role="group"
          aria-label="Preview monochrome theme"
          className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 border border-neutral-200"
        >
          <button
            type="button"
            onClick={() => setDarkUi(false)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              !darkUi ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600 hover:text-neutral-950'
            }`}
          >
            <Sun className="w-3 h-3" />
            White
          </button>
          <button
            type="button"
            onClick={() => setDarkUi(true)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              darkUi ? 'bg-neutral-950 text-white shadow-xs' : 'text-neutral-600 hover:text-neutral-950'
            }`}
          >
            <Moon className="w-3 h-3" />
            Black
          </button>
        </div>
      </div>

      {/* Android Device Shell */}
      <div className="w-full max-w-[380px] rounded-[2.25rem] border-[6px] border-neutral-950 bg-neutral-950 shadow-2xl overflow-hidden">
        <div className={`w-full h-[600px] flex flex-col relative ${surfaceBg} transition-colors duration-200`}>
          {/* Android Status Bar */}
          <div className={`px-5 pt-2.5 pb-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums ${topBarBg} text-white`}>
            <span>09:42</span>
            <div className="w-16 h-3.5 rounded-full bg-black/60 border border-white/10" aria-hidden="true" />
            <span>5G · 98%</span>
          </div>

          {/* Call Preview Banner */}
          {callBanner && (
            <div className="absolute top-10 inset-x-3 z-30 bg-neutral-900 text-white border border-neutral-700 rounded-xl px-3.5 py-2.5 flex items-center justify-between shadow-lg">
              <div className="flex items-center gap-2.5 min-w-0">
                <Phone className="w-4 h-4 shrink-0" />
                <span className="text-xs font-medium truncate">{callBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setCallBanner(null)}
                className="text-xs text-neutral-300 hover:text-white px-2 py-0.5 border border-neutral-700 rounded cursor-pointer shrink-0"
              >
                End
              </button>
            </div>
          )}

          {/* Status Overlay */}
          {activeStatus && (
            <div className="absolute inset-0 z-30 bg-neutral-950 text-white flex flex-col justify-between p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-black border border-neutral-700 text-white flex items-center justify-center text-xs font-bold overflow-hidden">
                    {activeStatus.isOfficial ? (
                      <img src={LOGO_DARK_SRC} alt="Voicine logo" className="w-full h-full object-contain p-1.5" referrerPolicy="no-referrer" />
                    ) : (
                      activeStatus.initials
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold">{activeStatus.name}</div>
                    <div className="text-[11px] text-neutral-400">{activeStatus.time}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStatus(null)}
                  className="text-xs px-3 py-1.5 border border-neutral-700 rounded-lg hover:bg-neutral-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
              <p className="font-display text-xl font-semibold leading-snug text-center px-3">
                {activeStatus.caption}
              </p>
              <div className="text-center text-[11px] text-neutral-400">
                Voicine · v1.1.0 Nandbox
              </div>
            </div>
          )}

          {/* App Header or Conversation Header */}
          {activeChat && tab === 'chats' ? (
            <>
              <div className={`px-3 py-2.5 flex items-center justify-between border-b ${topBarBg} text-white`}>
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveChatId(null)}
                    aria-label="Back to chat list"
                    className="p-1.5 -ml-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="w-8 h-8 rounded-lg bg-black border border-white/15 text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                    {activeChat.isOfficial ? (
                      <img src={LOGO_DARK_SRC} alt="Voicine" className="w-full h-full object-contain p-1" referrerPolicy="no-referrer" />
                    ) : (
                      activeChat.initials
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{activeChat.name}</div>
                    <div className="text-[11px] text-neutral-300 truncate">Nandbox encrypted</div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => triggerCallPreview(`Video calling ${activeChat.name}...`)}
                    aria-label="Video call preview"
                    className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Video className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerCallPreview(`Voice calling ${activeChat.name}...`)}
                    aria-label="Voice call preview"
                    className="p-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Chat Conversation Messages */}
              <div
                className={`flex-1 overflow-y-auto px-3 py-3 space-y-2.5 ${
                  darkUi ? 'bg-neutral-950' : 'bg-neutral-100'
                }`}
              >
                <div className="text-center my-1">
                  <span
                    className={`inline-block text-[10px] px-2.5 py-1 rounded-md border ${
                      darkUi
                        ? 'bg-neutral-900 border-neutral-800 text-neutral-400'
                        : 'bg-white border-neutral-200 text-neutral-500'
                    }`}
                  >
                    End-to-end private · Voicine B&amp;W UI
                  </span>
                </div>

                {activeChat.messages.map((msg) => {
                  const isMe = msg.sender === 'me';
                  const bubbleClass = isMe
                    ? darkUi
                      ? 'bg-white text-neutral-950'
                      : 'bg-neutral-950 text-white'
                    : darkUi
                      ? 'bg-neutral-900 text-neutral-100 border border-neutral-800'
                      : 'bg-white text-neutral-900 border border-neutral-200';

                  return (
                    <div key={msg.id} className={`flex ${isMe ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[82%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${bubbleClass}`}>
                        {msg.voiceDuration ? (
                          <div className="flex items-center gap-2.5 py-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPlayingVoiceId((cur) => (cur === msg.id ? null : msg.id))
                              }
                              aria-label={playingVoiceId === msg.id ? 'Pause voice note' : 'Play voice note'}
                              className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                                darkUi ? 'bg-white text-neutral-950' : 'bg-neutral-950 text-white'
                              }`}
                            >
                              {playingVoiceId === msg.id ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5 ml-0.5" />
                              )}
                            </button>
                            <div className="flex items-center gap-0.5 h-5" aria-hidden="true">
                              {[35, 65, 90, 50, 80, 40, 75, 95, 55, 70, 45, 60].map((h, i) => (
                                <span
                                  key={i}
                                  style={{ height: `${h}%` }}
                                  className={`w-0.5 rounded-full ${
                                    playingVoiceId === msg.id
                                      ? darkUi
                                        ? 'bg-white'
                                        : 'bg-neutral-950'
                                      : 'bg-neutral-500/60'
                                  }`}
                                />
                              ))}
                            </div>
                            <span className="text-[10px] font-mono tabular-nums opacity-75">
                              {msg.voiceDuration}
                            </span>
                          </div>
                        ) : (
                          <p>{msg.text}</p>
                        )}
                        <div className="mt-1 flex items-center justify-end gap-1 text-[10px] opacity-65 font-mono tabular-nums">
                          <span>{msg.time}</span>
                          {isMe && <CheckCheck className="w-3 h-3" />}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Message Composer */}
              <form
                onSubmit={handleSendMessage}
                className={`p-2.5 border-t flex items-center gap-2 ${
                  darkUi ? 'bg-neutral-900 border-neutral-800' : 'bg-white border-neutral-200'
                }`}
              >
                <input
                  type="text"
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  placeholder="Type a message..."
                  aria-label="Type a test message"
                  className={`flex-1 text-xs px-3 py-2 rounded-full border focus:outline-none focus:ring-1 ${
                    darkUi
                      ? 'bg-neutral-950 border-neutral-700 text-white placeholder:text-neutral-500 focus:ring-white'
                      : 'bg-neutral-100 border-neutral-200 text-neutral-950 placeholder:text-neutral-500 focus:ring-neutral-950'
                  }`}
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                    darkUi
                      ? 'bg-white text-neutral-950 hover:bg-neutral-200'
                      : 'bg-neutral-950 text-white hover:bg-neutral-800'
                  }`}
                >
                  {composerText.trim() ? <Send className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                </button>
              </form>
            </>
          ) : (
            <>
              {/* Main WhatsApp-Style Top Header */}
              <div className={`px-4 pt-3 pb-2 border-b ${topBarBg} text-white`}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={LOGO_DARK_SRC}
                      alt="Voicine Logo"
                      referrerPolicy="no-referrer"
                      className="w-7 h-7 rounded-lg object-contain bg-black p-1 border border-white/20"
                    />
                    <span className="font-display text-base font-semibold tracking-tight">
                      Voicine
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-neutral-400">v1.1.0</span>
                </div>

                {/* WhatsApp-style 3 Tabs: Chats, Status, Calls */}
                <div className="grid grid-cols-3 text-xs font-medium">
                  {(['chats', 'status', 'calls'] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setTab(item)}
                      className={`pb-2 capitalize text-center border-b-2 transition-colors cursor-pointer ${
                        tab === item
                          ? 'border-white text-white'
                          : 'border-transparent text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tab Content */}
              <div className="flex-1 overflow-y-auto">
                {tab === 'chats' && (
                  <div>
                    <div className={`p-2.5 border-b ${dividerColor}`}>
                      <div className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border ${subSurface}`}>
                        <Search className={`w-3.5 h-3.5 ${mutedText}`} />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search chats..."
                          aria-label="Search chats"
                          className="w-full bg-transparent text-xs focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className={`divide-y ${dividerColor}`}>
                      {filteredChats.map((thread) => (
                        <button
                          key={thread.id}
                          type="button"
                          onClick={() => handleSelectChat(thread.id)}
                          className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                            darkUi ? 'hover:bg-neutral-900' : 'hover:bg-neutral-50'
                          }`}
                        >
                          <div
                            className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden border ${
                              thread.isOfficial
                                ? darkUi
                                  ? 'bg-black border-neutral-700 text-white'
                                  : 'bg-white border-neutral-300 text-neutral-950'
                                : darkUi
                                  ? 'bg-neutral-900 border-neutral-700 text-white'
                                  : 'bg-neutral-950 border-neutral-950 text-white'
                            }`}
                          >
                            {thread.isOfficial ? (
                              <img
                                src={darkUi ? LOGO_DARK_SRC : LOGO_LIGHT_SRC}
                                alt={thread.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain p-1.5"
                              />
                            ) : (
                              thread.initials
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold truncate">{thread.name}</span>
                              <span className={`text-[10px] font-mono tabular-nums shrink-0 ${mutedText}`}>
                                {thread.time}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 mt-0.5">
                              <span className={`text-xs truncate ${mutedText}`}>{thread.subtitle}</span>
                              {thread.unread > 0 && (
                                <span
                                  className={`w-4 h-4 rounded-full text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${
                                    darkUi ? 'bg-white text-neutral-950' : 'bg-neutral-950 text-white'
                                  }`}
                                >
                                  {thread.unread}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                      {filteredChats.length === 0 && (
                        <div className={`p-8 text-center text-xs ${mutedText}`}>
                          No matching conversations.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {tab === 'status' && (
                  <div className={`divide-y ${dividerColor}`}>
                    {STATUS_UPDATES.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setActiveStatus(st)}
                        className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                          darkUi ? 'hover:bg-neutral-900' : 'hover:bg-neutral-50'
                        }`}
                      >
                        <div
                          className={`w-11 h-11 rounded-full p-0.5 border-2 shrink-0 ${
                            darkUi ? 'border-white' : 'border-neutral-950'
                          }`}
                        >
                          <div
                            className={`w-full h-full rounded-full flex items-center justify-center text-xs font-bold overflow-hidden ${
                              st.isOfficial
                                ? darkUi
                                  ? 'bg-black text-white'
                                  : 'bg-white text-neutral-950'
                                : darkUi
                                  ? 'bg-neutral-800 text-white'
                                  : 'bg-neutral-950 text-white'
                            }`}
                          >
                            {st.isOfficial ? (
                              <img
                                src={darkUi ? LOGO_DARK_SRC : LOGO_LIGHT_SRC}
                                alt={st.name}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-contain p-1.5"
                              />
                            ) : (
                              st.initials
                            )}
                          </div>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold truncate">{st.name}</div>
                          <div className={`text-xs truncate ${mutedText}`}>{st.time}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {tab === 'calls' && (
                  <div className={`divide-y ${dividerColor}`}>
                    {CALL_LOGS.map((call) => (
                      <div key={call.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                              darkUi ? 'bg-neutral-900 text-white border border-neutral-700' : 'bg-neutral-950 text-white'
                            }`}
                          >
                            {call.initials}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">{call.name}</div>
                            <div className={`flex items-center gap-1.5 text-xs ${mutedText}`}>
                              {call.direction === 'incoming' ? (
                                <PhoneIncoming className="w-3 h-3 shrink-0" />
                              ) : (
                                <PhoneOutgoing className="w-3 h-3 shrink-0" />
                              )}
                              <span className="truncate">
                                {call.time} · {call.duration}
                              </span>
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            triggerCallPreview(
                              `${call.kind === 'video' ? 'Video' : 'Voice'} calling ${call.name}...`,
                            )
                          }
                          aria-label={`Call ${call.name}`}
                          className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                            darkUi
                              ? 'border-neutral-800 hover:bg-neutral-900 text-white'
                              : 'border-neutral-200 hover:bg-neutral-100 text-neutral-950'
                          }`}
                        >
                          {call.kind === 'video' ? (
                            <Video className="w-4 h-4" />
                          ) : (
                            <Phone className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
