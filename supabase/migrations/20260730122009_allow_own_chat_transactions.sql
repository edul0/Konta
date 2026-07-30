create policy "Users create their own transactions"
  on public.transactions
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

grant insert on public.transactions to authenticated;
