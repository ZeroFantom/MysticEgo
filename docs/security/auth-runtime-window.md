# Offline recovery publication: runtime write window

Guarded Auth (`Authorization:Recovery:GuardUserAndRoleMutations`) requires the independently provisioned authority schema plus additive `core/Models.Autorization/Data/recovery-authority-runtime-window.sql`. Do not run these scripts on the Auth data database. This changes opt-in startup: without the independent runtime-window capability the application does not proceed to schema, seed, discovery or hosted workers.

Each guarded host startup allocates an immutable window before writing; its independent pending marker invalidates the previously published digest and blocks new publication. Multiple instances create separate windows. Normal shutdown, crash, lost connection and restart do not clear them. The mutation login cannot close a window, including through the ordinary mutation completion function.

**Conservative operational limitation:** online checkpoint publication is unavailable while any window is open. This is not a continuous availability or online backup solution. All actual Auth writers must run in guarded mode, including external tools and replicas, or be fenced offline; the independent marker cannot prevent an unconfigured process from writing directly to an Auth database. No automatic restore activation.

Offline owner procedure:

1. Stop all Auth instances, background services, maintenance, DB writers and key-ring writers. Verify independently that no corresponding process or connection can continue writing; stop restart policies. Inspect the authoritative source and reconcile individual committed mutations using their original receipts. Do not clear unknown mutation outcomes.
2. Use the independent owner account (not the runtime/publisher login) to inspect `recovery_authority.runtime_window`, matching each window to the trusted deployment history and startup log. An unknown window requires investigation. Only after independent proof of stopped writers, close exact window IDs with the owner-only function `recovery_authority.close_runtime_window(realm,window_id)`. No arbitrary mass close.
3. While all writers remain stopped, take the writer-fenced private snapshot and encrypted key-ring envelope; CAS-publish its digest using the separately authorized publisher. Refuse on unresolved mutations, generation change, lost source trust or missing key material.
4. Starting a new guarded Auth instance invalidates the published checkpoint before it writes. Do not use the prior checkpoint as current after restart; it remains a historical encrypted artifact only. A durable, production-safe online checkpoint/restore policy still needs acceptance.

The test fixture exercises real independent PostgreSQL roles, two open windows, restart persistence, denial of publication, ordinary completion bypass denial, owner-only close, and publication after both are closed. It does not prove that the operator actually stopped production writers.

## Дополнительная репетиция (CI)

Отдельный LOGIN владельца наследует NOLOGIN `mystic_recovery_owner` и не является superuser/CREATEDB/CREATEROLE/REPLICATION. Закрытие конкретного window проверяется через этот LOGIN, а не через bootstrap administrator. Runtime, publisher, attester и consumer не закрывают окна. Неизвестный, чужой и уже закрытый ID отклоняются; обычная незавершённая мутация продолжает блокировать публикацию. Проверяется реальная конкурирующая SQLite writer transaction: отказ до создания снимка, без изменения independent generation. После освобождения блокировки и закрытия известного окна отдельным owner возможна зашифрованная публикация и карантинный restore. Это тест fixture, не операционное разрешение активации. Наличие блокировки не заменяет проверку остановки всех процессов, внешних writers и key-ring writers. В production ничего не запускать без отдельной приёмки.
