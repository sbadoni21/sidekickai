// src/components/chat/ChatMessage.tsx
import React from 'react';
import FormattedResponse from './FormattedResponse';

interface ChatMessageProps {
  role: 'user' | 'gemini' | 'assistant';
  text: string;
  timestamp?: number;
  isLoading?: boolean;
}

export const ChatMessage: React.FC<ChatMessageProps> = ({ 
  role, 
  text, 
  timestamp,
  isLoading = false 
}) => {
  const isUser = role === 'user';
  const isAssistant = role === 'gemini' || role === 'assistant';

  if (isLoading) {
    return (
      <div className="flex justify-start mb-3">
        <div className="bg-white text-slate-500 px-3 py-1.5 rounded-xl text-xs border border-slate-200 shadow-sm mr-12">
          <span className="inline-flex items-center gap-1">
            <span className="motion-safe:animate-pulse text-slate-400">●</span>
            <span className="motion-safe:animate-pulse animation-delay-200 text-slate-400">●</span>
            <span className="motion-safe:animate-pulse animation-delay-400 text-slate-400">●</span>
            <span className="ml-2">Thinking...</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full flex ${isUser ? 'justify-end' : 'justify-start'} mb-3`}>
      <div
        className={`max-w-[85%] px-3 py-2 rounded-xl shadow-sm border ${
          isUser
            ? 'bg-slate-800 text-slate-50 ml-12 border-slate-700'
            : 'bg-white text-slate-800 mr-12 border-slate-200'
        }`}
      >
        {/* Display formatted response for assistant messages */}
        {isAssistant ? (
          <FormattedResponse content={text} />
        ) : (
          <div className="text-[13px] leading-relaxed whitespace-pre-wrap">
            {text}
          </div>
        )}
        
        {/* Optional timestamp */}
        {timestamp && (
          <div className={`text-[10px] mt-1 ${isUser ? 'text-slate-400' : 'text-slate-400'}`}>
            {new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
        )}
      </div>
    </div>
  );
};

export default ChatMessage;