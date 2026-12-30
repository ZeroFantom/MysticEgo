using Models.Autorization.Services;
namespace Api.Auth.Controllers;

/// <summary>One dispatch path for authenticated callback and polling envelopes. No raw public JSON accepted here.</summary>
public sealed class MessengerDispatch(IConfiguration configuration,MessengerIngress ingress,MessengerOutbound outbound,
    MessengerIdentityService identities,ChatRpGroupDispatch groupRp,TimeProvider clock)
{
    public async Task Process(VerifiedMessengerUpdate update,CancellationToken ct)
    {
        var realm=update.Realm;var config=MessengerConfiguration.Read(configuration,realm.Provider);
        if(config is null||config.Value.Realm!=realm||(config.Value.Secret is null)!=update.Polling)return;
        var now=clock.GetUtcNow();var message=MessengerWebhookProof.Private(update,now);
        if(message is not null)
        {
            var result=await ingress.Process(realm,message,ct,configuration.GetValue<bool>("Messenger:WorldTransport:Enabled"));
            var token=MessengerConfiguration.ReplyToken(configuration,realm);
            if(token is null||MessengerOutbound.ReplyText(result) is null)return;
            if(result is MessengerIngressStatus.Linked or MessengerIngressStatus.Unlinked)
                result=await identities.Resolve(realm,message.Sender,ct) is null?MessengerIngressStatus.Unlinked:MessengerIngressStatus.Linked;
            // Durable receipt commits before best-effort network reply. Never resend on replay.
            await outbound.Reply(realm,message,result,token,ct);return;
        }
        if(!configuration.GetValue<bool>("Messenger:GroupRp:Enabled"))return;
        var tg=realm.Provider=="telegram";
        var control=tg?ChatRpGroupProof.TelegramControl(update,now):ChatRpGroupProof.VkControl(update,now);
        if(control is not null){await groupRp.Control(control,ct);return;}
        var decision=tg?ChatRpGroupProof.TelegramDecision(update,now):ChatRpGroupProof.VkDecision(update,now);
        if(decision is not null){await groupRp.Decide(decision,ct);return;}
        var rp=tg?ChatRpGroupProof.Telegram(update,now,groupRp.ResolveCustom):ChatRpGroupProof.Vk(update,now,groupRp.ResolveCustom);
        if(rp is not null)await groupRp.Process(rp,ct);
    }
}
