/* Supabase connection details for Dry Lab.

   Both values below are meant to be public. Supabase calls the second one a
   publishable key and says so itself: it is built to sit in page source. What keeps
   the table safe is the row level security in supabase-setup.sql, which limits every
   member to their own row, not this key being secret.

   Never put a secret key here. Supabase lists those separately, under "Secret keys",
   and one of them would bypass every policy for anyone who read this file.

   Empty these two strings and the lab runs with no tracking at all, which is still a
   perfectly good way to use it. */
window.DRYLAB_SUPABASE = {
  url: 'https://qedcgczoliipnvqwrgps.supabase.co',
  anonKey: 'sb_publishable_l5qB-R5hnXe9xjIlVW0QvA_vJVSUXCw'
};
