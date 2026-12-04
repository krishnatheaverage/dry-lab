# Dry Lab

A computational chemistry lab that runs in a browser tab. No install, no account
needed, no glassware. Built for schools that cannot afford a wet lab but can open a laptop.

**Live: https://drylabchem.com**

Students type a molecule, see it drawn, compute descriptors from it, train a model on
real measured data, find the compounds the model gets wrong, build the molecule in
three dimensions, heat it up and watch it vibrate, dock it against another molecule,
and solve the Hartree-Fock equations for its electrons.

The lesson text, the chemistry, the models, the force field, the integrator and the
quantum chemistry are all in this repository. There is no build step, no framework and
no CDN: the page is one HTML file, eleven scripts and two CSV files, served as they
are.

## The course

Thirteen lessons in six units, about ten hours end to end. The site opens on a course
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

**Unit 4, molecules in space.**

8. **A molecule in three dimensions.** A UFF force field written out in full (Rappé
   *et al.*, *J. Am. Chem. Soc.* 114, 10024, 1992), Gasteiger partial charges, and a
   conjugate-gradient minimiser. Bond lengths and angles are checked against measured
   values on screen, and the gradient is checked against a numerical derivative.
9. **Atoms in motion.** Velocity Verlet on every atom, a Langevin thermostat, a
   trajectory you can watch, and a timestep you can push until the energy blows up.

**Unit 5, electrons and binding.**

10. **Where the electrons go.** Hückel theory, the orbitals of benzene, and the one
    parameter fitted to measured absorption spectra.
11. **Solving for the electrons.** Hartree-Fock and exchange-only local density theory
    over STO-3G Gaussians, with the integrals in closed form. No fitted parameters at
    all. Ends on the H₂ energy curve, where Hartree-Fock misses the dissociation limit
    by 245 kcal/mol for a reason the lesson derives by hand.
12. **Fitting one molecule to another.** A scoring function, a Nelder-Mead search over
    six rigid-body degrees of freedom, and what it gets wrong about two water
    molecules.

**Unit 6, your own question.**

13. **Your own question.** An open capstone with a write-up that fills in the real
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

## What the physics reproduces

The force field, the integrator, the Huckel solver and the SCF were each checked
against a number that does not come from this code. Every figure below is what the
repository produces now.

**Geometry** (UFF, after conjugate-gradient minimisation):

| Quantity | Dry Lab | Measured |
|---|---|---|
| Water H-O-H angle | 104.5° | 104.5° |
| Methane H-C-H angle | 109.5° | 109.5° |
| Ethane C-C | 1.519 Å | 1.535 Å |
| Ethane rotation barrier | 2.96 kcal/mol | 2.9 kcal/mol |
| Benzene C-C, and ring flatness | 1.399 Å, 0.0000 Å out of plane | 1.397 Å, flat |
| Ethyne C≡C, H-C-C | 1.206 Å, 180.0° | 1.203 Å, 180° |
| Cyclohexane ring torsions | ±56° (a chair) | ±55° |
| Amide O=C-N-C, C-N | 180.0°, 1.372 Å | planar, 1.33 Å |

The analytical gradient agrees with a central difference to 2 × 10⁻⁸ relative error,
checked term by term on jolted geometries rather than at a minimum, because at a
minimum a torsion error is invisible. All 1,128 ESOL compounds build in 20 ms each
with no crash, no NaN and no overlapping atoms.

**Dynamics**: energy drift scales as the square of the timestep, as velocity Verlet
requires, and bond-length fluctuations match √(kT/k) across eight test cases.

**Hückel theory** reproduces every textbook eigenvalue exactly. Fitting β to measured
absorption maxima gives R² = 0.993 within the polyenes, but only with a 2.42 eV
intercept, which is the electron repulsion the method leaves out. Both fits are
reported.

**Hartree-Fock and local density theory** over STO-3G:

| Quantity | Dry Lab | Reference |
|---|---|---|
| H₂ total energy at 1.4 a₀ | −1.116714 Eh | −1.1167 Eh |
| H₂ orbital energies | −0.5782, +0.6703 Eh | −0.5782, +0.6703 Eh |
| HeH⁺ at 1.4632 a₀ (ζ = 2.0925) | −2.860659 Eh | −2.8606 Eh |
| He atom | −2.807784 Eh | −2.8077 Eh |
| H₂ bond length | 0.712 Å | 0.712 Å (HF/STO-3G) |
| H₂ at 8 a₀ | −0.610 Eh | −0.613 Eh (analytic RHF limit) |
| Exchange grid, electron count | 1.00000000 | 1 |
| LDA exchange of the exact H 1s density | −0.212741503 Eh | −0.212741503 Eh (closed form) |

That last row is the integration grid agreeing with a closed form to fifteen digits.
The row above it is the point of lesson 11: restricted Hartree-Fock misses the H₂
dissociation limit by 245 kcal/mol, and the limit it reaches instead can be derived by
hand.

**Docking** gets the shape of the water dimer right and its strength wrong. All 80 of
80 random starts reach the same pose, with a hydrogen pointing at the other molecule's
oxygen, which is the hydrogen bond. The distance comes out at 2.83 Å against a
measured 1.95, and the energy at −1.13 kcal/mol against a measured −5.0. Scaling the
partial charges by 2.0 gives −4.29 kcal/mol and 2.60 Å, so most of the shortfall is
the charges rather than the search.

Three limitations are taught rather than hidden. Gasteiger charges come out about 1.4×
too small, which the dipole moments show directly and which is most of why the water
dimer above is weak. Exchange-only local density theory recovers 68.1% of the exact
exchange energy of a hydrogen atom, and the missing third is the approximation, not
the grid. And torsion populations from short trajectories are statistically unstable,
so the dynamics lesson validates on bond fluctuations instead and says why.

## Files

| File | What it holds |
|---|---|
| `index.html` | the page, the styles, and the text of all thirteen lessons |
| `chem.js` | SMILES parser, rings, aromaticity, descriptors |
| `depict.js` | 2D coordinates and the structure drawing |
| `sketch.js` | the structure editor, and the SMILES writer behind it |
| `ml.js` | ridge regression, logistic regression, cross-validation, metrics |
| `mech.js` | the UFF force field, Gasteiger charges, and the minimiser |
| `md.js` | velocity Verlet, thermostats, and trajectory statistics |
| `quantum.js` | Hückel theory and the symmetric eigensolver |
| `scf.js` | Gaussian integrals, Hartree-Fock, the LDA functional and its grid |
| `dock.js` | the scoring function and the Nelder-Mead pose search |
| `view3d.js` | the 3D molecule renderer, on a plain canvas |
| `app.js` | the modules, the charts and the interface |
| `data/` | the two datasets as CSV |
| `members.js` | the member counter and the optional account |
| `supabase-config.js` | where the two Supabase keys go, empty by default |
| `supabase-setup.sql` | the table and security policies, to paste into Supabase |
| `test/members.test.js` | the counter's failure paths and the account flows, against a stubbed `fetch` |

## Counting members

The lab counts how many people use it, and nothing else. This is on.

What gets sent: a random id that Supabase generates, and one number for how many
modules have been opened. What never gets sent: names, emails,
passwords, notes, written work and dates. A student's notes and capstone report
stay in their own browser.

Two requests do the whole job, an anonymous sign-up and an upsert of that one
number, so `members.js` calls them directly and no client library is downloaded.
Nothing here loads from a content delivery network either.

The count is per browser, so it measures use rather than people, and one browser
can account for two rows at the most. Supabase lets a refresh token be spent only
once, and a reload or a second tab can spend the same one twice, which leaves that
browser holding a session it cannot write with. The session is then rebuilt by
signing in again anonymously, and that is a second row. A browser does this at most
once, so the count can run slightly high but never multiplies.

`node test/members.test.js` drives all of that against a stubbed `fetch`: an expired
token, a second tab that has already rotated the session, a refresh that is refused,
the one-renewal cap, two writes racing, and blank keys. It writes nothing to a real
project. The refresh path was also checked against the live project by breaking a
stored access token on purpose; the row came back under the same member id.

## Optional accounts

A student can make an account with an email and a password, from the button at the
top right or the link under "Start lesson 1". Nothing asks them to. The account
remembers which lessons they have opened and marked done, so their ticks follow them
to another computer. Notes and write-ups still stay in the browser.

An account adds two things to the member's row: the list of lesson ids opened and
the list marked done. The email and password are held by Supabase Auth in its own
table and never reach ours.

Signing up does not create a second member. The browser already has an anonymous
member, and `members.js` turns that user into the account (the email first, then
the password, which is the order Supabase documents), so the id and the row stay the
same. Logging in on another computer deletes that computer's anonymous row, so one
student with an account counts once however many machines they use. Logging out
clears the lesson ticks from that browser, which suits a shared school computer, and
the next visit there starts a fresh anonymous member.

Two settings matter. **Authentication → Sign In / Providers → Confirm email** must be
off, because Supabase's built-in mailer only delivers to the project's own team and a
student's sign-up would otherwise wait on an email that never arrives. With it off
there is also no password reset by email; that needs a mail service connected under
**Authentication → Emails**. The page tells students this when they sign up.

An account whose login can no longer be refreshed is logged out and asked for its
password, and never falls back to a new anonymous sign-in, which would quietly log the
student out and start a second row for them. `node test/members.test.js` covers that
path along with sign-up, a taken email, a wrong password, logging in on a second
computer and logging out. The whole flow was also driven in a browser against a local
stand-in for Supabase, before touching the live project.

Count accounts in the SQL editor:

```sql
select count(*) as accounts from auth.users where email is not null and email <> '';
```

## Keys, setup and caveats

The key in `supabase-config.js` is a publishable key, which Supabase builds to sit
in page source. The row level security in `supabase-setup.sql` is what actually
protects the table: each member can read, write and delete their own row and no
other. The delete policy exists for the one case above, a browser dropping its own
anonymous row when it logs in to an account. Checked against the live project rather
than assumed for the read and write policies. A second anonymous member asking for the whole table gets back `[]`, and
writing to somebody else's row returns 403.

To point it at a different project: make one at [supabase.com](https://supabase.com),
run `supabase-setup.sql` in the SQL editor, turn on **Authentication → Sign In /
Providers → Anonymous sign-ins**, turn **Confirm email** off on the same page, then put the project URL and the publishable key
into `supabase-config.js`. Never put a secret key there. Emptying both strings turns
counting off and the lab goes back to talking to no server at all.

Read your numbers in the SQL editor:

```sql
select count(*) as members from public.members;
select modules_done, count(*) from public.members group by 1 order by 1;
```

Three honest caveats. Without an account, sign-in is per browser, so one person on a
phone and a laptop counts twice and clearing browser storage creates a new member; read the number as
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
met probability yet. Lesson 13 is the one worth two weeks.

Units 4 and 5 do not depend on units 2 and 3 and can be taught first. They need
trigonometry and the idea of a derivative; lesson 11 also assumes a student has met
matrices, although it shows the whole calculation rather than asking for any of it.
A class that has done none of that can still run the lessons and read the comparisons
against measurement, which is most of the value.

The questions in lesson 6 have no answer key on purpose. The compounds the model
fails on fail for chemical reasons, and arguing about why is worth the class time.
Lesson 11 ends the same way: the H2 curve goes to the wrong place, and working out
what a single orbital can and cannot describe is the lesson rather than a footnote
to it.

## Licence

MIT for the code. The datasets are redistributed from their public releases and
belong to their original authors.
