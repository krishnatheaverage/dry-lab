# Dry Lab

A computational chemistry lab that runs in a browser tab. No install, no account,
no glassware. Built for schools that cannot afford a wet lab but can open a laptop.

**Live: https://drylabchem.com**

Students type a molecule, see it drawn, compute descriptors from it, train a model
on real measured data, and then go looking for the compounds the model gets wrong.

The lesson text, the chemistry and the models are all in this repository. There is no
build step and no framework: the page is one HTML file, six scripts and two CSV files,
served as they are.

## The course

Eight lessons in four units, about six hours end to end. The site opens on a course
page that lists every unit, and one lesson is on screen at a time. Lessons carry a
tick once a student presses the button at the foot of the page, and the rail keeps a
running count, which is held in that browser and nowhere else.

**Unit 1, molecules as data.**

1. **Molecules as text.** SMILES syntax, with the structure redrawn as you type and
   six exercises that check themselves. There is also a structure editor, so a student
   who has never seen SMILES can draw a molecule and watch the string write itself.
2. **Numbers from a structure.** Molecular weight, polar surface area, hydrogen-bond
   counts, rotatable bonds, ring counts, and Lipinski's rule of five.

**Unit 2, fitting a model.**

3. **Look at the data first.** All 1,128 compounds, a scatter plot against any
   descriptor, a histogram, and a ranking of which descriptor tracks solubility best.
4. **One line through the data.** Least squares, then the same line found again by
   gradient descent, with the loss curve animating as it goes.
5. **Hold some data back.** Feature selection, a ridge penalty, train against test,
   and five-fold cross-validation.

**Unit 3, judging a model.**

6. **Read the errors.** Residual plots and the twenty worst predictions, with
   notebook prompts asking what those compounds have in common.
7. **A yes or no answer.** Logistic regression on toxicity screens, a confusion
   matrix, an ROC curve, and a demonstration of why accuracy is the wrong score when
   97% of the answers are "no".

**Unit 4, your own question.**

8. **Your own question.** An open capstone with a write-up that fills in the real
   numbers from whatever the student ran.

## The data

Both datasets are public and are loaded in full, not sampled.

- **ESOL** (Delaney, *J. Chem. Inf. Comput. Sci.* 44, 1000, 2004): 1,128 compounds
  with measured water solubility as log S in mol/L, from -11.60 to 1.58.
- **Tox21**: 7,980 compounds screened across 12 assays, with between 2.9% and 16.2%
  of compounds active depending on the assay.

## The chemistry code

There is no RDKit here and nothing loads from a content delivery network. The SMILES
parser, ring perception, Hückel aromaticity for structures written in Kekulé form,
the Ertl polar-surface-area fragment table and every descriptor are written out in
`chem.js` so that a student can read them.

That invites the obvious question, so the code is checked against the descriptor
columns that ship inside the ESOL file, computed by reference software. Across all
1,128 compounds:

| Descriptor | Agreement | The exceptions |
|---|---|---|
| Molecular weight | 1128 / 1128 | none |
| Polar surface area | 1127 / 1128 | one aromatic N-oxide |
| Rotatable bonds | 1125 / 1128 | three disulfide groups |
| Ring count | 1124 / 1128 | four bridged cages (mirex, kepone, cineole) |
| H-bond donors | 1123 / 1128 | five thiols, since we count N and O only |
| Parsed without error | 1128 / 1128 | none |

## Drawing instead of typing

Module 1 carries a small structure editor. Atoms, bonds, charges, an eraser and ring
templates, with a click on empty space for a free ring, on an atom to hang a ring off
it, and on a bond to fuse a ring across it. Whatever is on the canvas is turned back
into SMILES on every edit and written into the text box, so the picture, the formula
and the descriptor tiles all follow the drawing. Drawing a carbon with five bonds is
allowed and reported rather than blocked, since arguing about why it cannot exist is
worth more than a disabled button.

The editor writes aromatic rings in lowercase the way a chemist does, which means it
has to work out which rings are aromatic. Here it goes slightly further than
`chem.js`: a double bond shared with a neighbouring ring still counts towards the six
pi electrons, so a drawn naphthalene comes out as `c1cccc2c1cccc2` rather than as a
Kekule string. Checked by taking all 1,128 ESOL compounds and the twelve preset
molecules through the editor's own representation and back out again:

| | |
|---|---|
| Same compound after the round trip | 1,132 / 1,140 |
| Rings with no Kekule form, so not drawable | 4 |
| Polar surface area off by 0.5 to 6.5 units | 4 |

The eight exceptions are aromatic N-oxides, sulfur heterocycles that carry two oxygens
on the ring sulfur, and three ESOL entries whose aromatic rings are written in a way
no Kekule structure fits. Typing any of them still works, because typed strings never
go through the editor.

## What the models actually score

These are the numbers the lab reproduces, not targets.

- Solubility, ridge regression on 13 descriptors, five-fold cross-validation:
  **R² = 0.73, RMSE = 1.09 log units**. That is in line with published baselines on
  this dataset.
- Toxicity, class-balanced logistic regression on the same descriptors, five-fold
  cross-validation: **ROC AUC 0.68 to 0.81** across the twelve assays, with precision
  as low as 0.06 on the rarest one.

Two results are kept visible rather than smoothed over, because both are teachable.
Setting the ridge penalty to zero with every feature selected is genuinely singular,
since molecular weight, heavy-atom count and carbon count carry nearly the same
information. And the worst-predicted compounds are uric acid, guanine and alloxantin,
flat molecules that hydrogen-bond into crystals the descriptors cannot see.

## Files

| File | What it holds |
|---|---|
| `index.html` | the page, the styles, and the text of all eight modules |
| `chem.js` | SMILES parser, rings, aromaticity, descriptors |
| `depict.js` | 2D coordinates and the structure drawing |
| `sketch.js` | the structure editor, and the SMILES writer behind it |
| `ml.js` | ridge regression, logistic regression, cross-validation, metrics |
| `app.js` | the modules, the charts and the interface |
| `data/` | the two datasets as CSV |
| `members.js` | the optional member counter |
| `supabase-config.js` | where the two Supabase keys go, empty by default |
| `supabase-setup.sql` | the table and security policies, to paste into Supabase |

## Counting members

The lab counts how many people use it, and nothing else. This is on.

What gets sent: a random id that Supabase generates, and one number between 0 and 8
for how many modules have been opened. What never gets sent: names, emails,
passwords, notes, written work and dates. A student's notes and capstone report
stay in their own browser.

Two requests do the whole job, an anonymous sign-up and an upsert of that one
number, so `members.js` calls them directly and no client library is downloaded.
Nothing here loads from a content delivery network either.

The key in `supabase-config.js` is a publishable key, which Supabase builds to sit
in page source. The row level security in `supabase-setup.sql` is what actually
protects the table: each member can read and write their own row and no other, and
there is no delete policy at all. Checked against the live project rather than
assumed. A second anonymous member asking for the whole table gets back `[]`, and
writing to somebody else's row returns 403.

To point it at a different project: make one at [supabase.com](https://supabase.com),
run `supabase-setup.sql` in the SQL editor, turn on **Authentication → Sign In /
Providers → Anonymous sign-ins**, then put the project URL and the publishable key
into `supabase-config.js`. Never put a secret key there. Emptying both strings turns
counting off and the lab goes back to talking to no server at all.

Read your numbers in the SQL editor:

```sql
select count(*) as members from public.members;
select modules_done, count(*) from public.members group by 1 order by 1;
```

Three honest caveats. Sign-in is per browser, so one person on a phone and a laptop
counts twice and clearing browser storage creates a new member; read the number as
usage, not as a roll call. Although our table holds no dates, Supabase Auth writes
`created_at` and `last_sign_in_at` on its own `auth.users` table and offers no way
to disable that. And anonymous sign-up is open to anyone who finds the page, so a
determined person could run the count up; Supabase suggests a captcha for this, at
the cost of putting a puzzle in front of every student.

A free Supabase project pauses after a week with no database activity and has a
500 MB limit. Neither matters much here, and if the project is asleep the lab still
works, it just stops counting.

## Running it locally

Any static server will do. The page fetches the CSV files, so opening `index.html`
straight off the disk will not load the data.

```
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## Teaching notes

Lessons 1 and 2 stand alone and need about one period each. Lessons 3 through 6 run
best as a sequence, because lesson 6 only makes sense once students have watched
their own model score well in lesson 5. Lesson 7 can be skipped if the class has not
met probability yet. Lesson 8 is the one worth two weeks.

The questions in lesson 6 have no answer key on purpose. The compounds the model
fails on fail for chemical reasons, and arguing about why is worth the class time.

## Licence

MIT for the code. The datasets are redistributed from their public releases and
belong to their original authors.
