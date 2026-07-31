create policy "Users update their own transactions"
on public.transactions
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users delete their own transactions"
on public.transactions
for delete
to authenticated
using ((select auth.uid()) = user_id);
