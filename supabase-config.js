/* Supabase connection details for Dry Lab.

   Leave these empty and the lab runs with no tracking at all, which is a perfectly
   good way to use it. Fill them in to count members.

   Both values below are safe to publish. The anon key is meant to sit in public
   page source. What protects the table is the row level security created by
   supabase-setup.sql, not this key being secret.

   Never put the service_role key here. That key bypasses every security policy,
   and anyone reading the page would get full access to the database. */
window.DRYLAB_SUPABASE = {
  url: '',
  anonKey: ''
};
