using System.Collections.Concurrent;
using Microsoft.AspNetCore.Http;
using Models.Data;
using MysticEgo.Deployment;

namespace MysticEgo.Distributed;

public sealed record AssistantMessage(Guid Id, string Role, string Text, DateTimeOffset At);

[Entity("mysticego.assistant.conversation", 1)]
public sealed class AssistantConversation
{
    [EntityKey] public Guid Id { get; set; }
    public AssistantMessage[] Messages { get; set; } = [];
}

public sealed class AssistantConversations(NodeState state, IHttpContextAccessor requests)
{
    private readonly ConcurrentDictionary<Guid, byte> _pending = new();

    // Keep service chats on their own nodes. Orchestra's shared history always requires
    // an authenticated per-request session, even if a host missed the middleware registration.
    private PersonalConversationSession? Session(Guid account)
    {
        if (state.Options.Kind != NodeKind.Orchestra) return null;
        var session = requests.HttpContext?.Features.Get<PersonalConversationSession>()
            ?? throw PersonalConversationSession.Denied();
        session.RequireOwner(account);
        return session;
    }

    public Task<AssistantMessage[]> Read(Guid account, CancellationToken ct) => Read(account, Session(account), ct);

    private async Task<AssistantMessage[]> Read(Guid account, PersonalConversationSession? session, CancellationToken ct)
    {
        var stored = await state.Data.GetAsync<AssistantConversation>(account, ct);
        if (stored is not null && stored.Id != account) throw PersonalConversationSession.Denied();
        if (session is not null) await session.Revalidate(account, ct);
        return stored?.Messages ?? [];
    }

    public async Task Clear(Guid account, CancellationToken ct)
    {
        var session = Session(account);
        Acquire(account);
        try
        {
            if (session is not null) await session.Revalidate(account, ct);
            await state.Data.DeleteAsync<AssistantConversation>(account, ct);
        }
        finally { _pending.TryRemove(account, out _); }
    }

    public async Task<object> Reply(Guid account, string actor, ILocalAssistantService assistant, LmChatRequest input, bool deviceTools, CancellationToken ct)
    {
        var session = Session(account);
        Acquire(account);
        try
        {
            var history = await Read(account, session, ct);
            var recent = Context(history);
            var sent = new AssistantMessage(Guid.NewGuid(), "user", input.Text?.Trim() ?? "", DateTimeOffset.UtcNow);
            var reply = await assistant.ChatAsync(actor, input, ct, recent, deviceTools);
            var received = new AssistantMessage(Guid.NewGuid(), "assistant", reply.Answer.Length > 0 ? reply.Answer : "Подготовлено предложение для подтверждения.", DateTimeOffset.UtcNow);
            // Generation can outlive a session. Check before committing, then withhold
            // the response if authorization is lost during the independent database write.
            if (session is not null) await session.Revalidate(account, ct);
            await state.Data.PutAsync(new AssistantConversation { Id = account, Messages = [..history.TakeLast(38), sent, received] }, ct);
            if (session is not null) await session.Revalidate(account, ct);
            // Never persist or replay an animation, including on another device reading history.
            object live = reply.Avatar is null ? received :
                new { received.Id, received.Role, received.Text, received.At, avatar = reply.Avatar };
            return new { answer = received.Text, reply.Proposals, sent, received = live };
        }
        finally { _pending.TryRemove(account, out _); }
    }

    private void Acquire(Guid account)
    {
        if (!_pending.TryAdd(account, 0))
            throw new AssistantApiException(StatusCodes.Status409Conflict, "Дождитесь ответа на предыдущее сообщение.");
    }

    private static LocalModelMessage[] Context(AssistantMessage[] history)
    {
        var remaining = 3800;
        var turns = new List<LocalModelMessage>();
        for (var index = history.Length - 2; index >= Math.Max(0, history.Length - 10); index -= 2)
        {
            var question = history[index];
            var answer = history[index + 1];
            var length = question.Text.Length + answer.Text.Length;
            if (length > remaining) break;
            turns.Add(new(answer.Role, answer.Text));
            turns.Add(new(question.Role, question.Text));
            remaining -= length;
        }
        turns.Reverse();
        return [..turns];
    }
}
