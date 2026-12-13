# Evaluation: baseline vs new

Scripts: ubn, bridge, marshall, apollo · 44 timestamps

| Metric | baseline | new |
|---|---:|---:|
| Licensed media (real photos/footage) | 39 | 40 |
| Generated maps/charts | 2 | 3 |
| Text cards (no licensed match) | 3 | 1 |
| Gaps (nothing) | 0 | 0 |
| Recovered by gap recovery | 0 | 2 |
| Period violations | 5 | 0 |
| Unverified portraits | 8 | 0 |
| Unrelated people shown | 5 | 0 |
| Portraits with identity evidence | 0 | 14 |
| Modern views labelled | 0 | 7 |
| Distinct visual categories | 17 | 17 |
| Back-to-back same category | 10 | 4 |
| Longest same-category run | 11 | 7 |
| Duplicate media (same file) | 0 | 0 |
| Same work used twice (other file) | 1 | 0 |
| Tragedy imagery used out of context | 0 | 0 |
| Run time (s) | 384 | 1531 |

## ubn

| Metric | baseline | new |
|---|---:|---:|
| Licensed media (real photos/footage) | 5 | 6 |
| Generated maps/charts | 2 | 3 |
| Text cards (no licensed match) | 3 | 1 |
| Gaps (nothing) | 0 | 0 |
| Recovered by gap recovery | 0 | 2 |
| Period violations | 1 | 0 |
| Unverified portraits | 0 | 0 |
| Unrelated people shown | 1 | 0 |
| Portraits with identity evidence | 0 | 0 |
| Modern views labelled | 0 | 1 |
| Distinct visual categories | 6 | 7 |
| Back-to-back same category | 1 | 0 |
| Longest same-category run | 2 | 1 |
| Duplicate media (same file) | 0 | 0 |
| Same work used twice (other file) | 0 | 0 |
| Tragedy imagery used out of context | 0 | 0 |

### ubn · baseline

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | place | Manhattan federal courthouse | Civic Center, Manhattan from One World Observatory | wikimedia |  |
| 0:05 | archival | Bloods | Bloods Don't Die (6 of 12) (3254499403) | wikimedia | PERIOD: Image from 2009 cannot show a 2001 record |
| 0:10 | title_card | Omar Portee | title_card |  |  |
| 0:15 | map | Map: New York vs West Coast | graphic |  |  |
| 0:20 | place | California | The University of California, Santa Barbara, California | loc | UNRELATED: Shows Santa Barbara, who is not part of this story |
| 0:24 | place | Manhattan federal courthouse | New York, United States (Unsplash Yhy7SUd6DSQ) | wikimedia |  |
| 0:30 | graphic | West Coast Bloods vs United Blood Nation | graphic |  |  |
| 0:34 | title_card | West Coast Bloods vs United Blood Nation | title_card |  |  |
| 0:39 | event | Manhattan police | Police Motorcycle motion blur in Manhattan NYC | wikimedia |  |
| 0:44 | title_card | Bloods | title_card |  |  |

### ubn · new

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | place | Manhattan federal courthouse | US Courthouse & Municipal Building, Centre Street, Lower Manhattan | openverse |  |
| 0:05 | graphic | Figure: 15 members | graphic |  |  |
| 0:10 | place | New York | Central Park New York City New York 23 cropped | wikimedia | recovered |
| 0:15 | map | Map: New York vs West Coast | graphic |  |  |
| 0:20 | place | California | Ventura, California (13) | openverse |  |
| 0:24 | title_card | New York Bloods court records | title_card |  |  |
| 0:30 | graphic | West Coast Bloods vs United Blood Nation | graphic |  |  |
| 0:34 | archival | Bloods | Bloods Don't Die (6 of 12) (3254499403) | wikimedia |  |
| 0:39 | event | Manhattan police | Police Motorcycle motion blur in Manhattan NYC | wikimedia |  |
| 0:44 | contextual | gang guide | Old Guide Stone in Gang (geograph 6438494) | wikimedia | recovered; ⚠ Modern view (2019) for a 2009 passage |

## bridge

| Metric | baseline | new |
|---|---:|---:|
| Licensed media (real photos/footage) | 12 | 12 |
| Generated maps/charts | 0 | 0 |
| Text cards (no licensed match) | 0 | 0 |
| Gaps (nothing) | 0 | 0 |
| Recovered by gap recovery | 0 | 0 |
| Period violations | 2 | 0 |
| Unverified portraits | 5 | 0 |
| Unrelated people shown | 1 | 0 |
| Portraits with identity evidence | 0 | 6 |
| Modern views labelled | 0 | 3 |
| Distinct visual categories | 4 | 3 |
| Back-to-back same category | 3 | 2 |
| Longest same-category run | 2 | 2 |
| Duplicate media (same file) | 0 | 0 |
| Same work used twice (other file) | 1 | 0 |
| Tragedy imagery used out of context | 0 | 0 |

### bridge · baseline

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | portrait | Emily Warren Roebling | Emily Warren Roebling plaque - Brookling Bridge, New York City | wikimedia | UNVERIFIED: Emily Warren Roebling is in the title, but the file shows something named after them |
| 0:07 | portrait | Washington Roebling | Battle of Antietam map | wikimedia | UNVERIFIED: Shows an object connected with Washington Roebling (map), not Washington Roebling |
| 0:13 | contextual | riverbed | Phantom Ridge," Black Hills, Dak | loc | PERIOD: Modern image (1890) for a 1870 passage |
| 0:20 | contextual | air pressure inside | 060726-N-8148A-018 (Jul. 26, 2006)US Navy (USN) Diver First Class (ND1 | wikimedia | PERIOD: Modern image (2006) for a 1870 passage |
| 0:26 | portrait | Washington Roebling | Signature of Washington Augustus Roebling | wikimedia | UNVERIFIED: Mentions Washington Roebling but shows something else (grave, statue, relative or property) |
| 0:32 | archival | Brooklyn Heights | View of New York: from Brooklyn Heights | loc |  |
| 0:37 | portrait | Emily Warren Roebling | Emily Warren Roebling plaque - Brookling Bridge, New York City | openverse | UNVERIFIED: Emily Warren Roebling is in the title, but the file shows something named after them |
| 0:43 | place | East River | New York City Midtown from the East River UN | wikimedia |  |
| 0:50 | portrait | Arthur | Émile-Arthur Thouar by Eugène Pirou | wikimedia | UNVERIFIED: Arthur is a single name; only a verified Wikidata image can identify them; UNRELATED: Shows Eugène Pirou, who is not part of this story |
| 0:57 | portrait | Emily Roebling | John, Washington, and Emily Roebling - Brooklyn Celebrity Path - DSC07 | wikimedia |  |
| 1:02 | place | Bridge | Yavuz Sultan Selim Bridge Istanbul | wikimedia |  |
| 1:08 | contextual | P T Barnum Bridge | Residence of P.T. Barnum (NYPL b11707675-G90F067 012ZF) | wikimedia |  |

### bridge · new

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | portrait | John A. Roebling | John A Roebling | wikimedia | ✔ Caption names “John A. Roebling” and the file is in Commons category “John A. Roebling” |
| 0:07 | portrait | Washington Roebling | WashingtonAugustusRoebling | wikimedia | ✔ Image of Wikidata item Q966054 (American civil engineer (1837–1926)) |
| 0:13 | archival | Brooklyn Bridge 1870s | The great East River bridge- to connect the cities of New York & Brook | wikimedia |  |
| 0:20 | archival | Brooklyn Bridge 1870s | Brooklyn Bridge anchor plate | wikimedia |  |
| 0:26 | portrait | Washington Roebling | Brooklyn Museum - Portrait of Washington A. Roebling - Théobald Chartr | wikimedia | ✔ Caption names “Washington Roebling” and the file is in Commons category “Washington Roebling”; ⚠ Photo from 1899; narration is about 1872 |
| 0:32 | place | Brooklyn Heights | View of New York: from Brooklyn Heights | loc |  |
| 0:37 | portrait | Emily Warren Roebling | Brooklyn Museum - Portrait of Emily Warren Roebling - Charles-Émile-Au | wikimedia | ✔ Caption names “Emily Warren Roebling” and the file is in Commons category “Emily Warren Roebling”; ⚠ Photo from 1896; narration is about 1872 |
| 0:43 | place | East River | Sunset on East River | loc |  |
| 0:50 | archival | Brooklyn Bridge opening 1883 | The grand opening march over the Brooklyn Bridge - F. Opper. LCCN20126 | wikimedia |  |
| 0:57 | portrait | Emily Warren Roebling | John, Washington, and Emily Roebling - Brooklyn Celebrity Path - DSC07 | wikimedia | ✔ Caption names “Emily Warren Roebling”; ⚠ Photo from 2013; narration is about 1883 |
| 1:02 | archival | Brooklyn Bridge stampede 1883 | The Deadly Stampede on the Brooklyn Bridge | wikimedia |  |
| 1:08 | portrait | P. T. Barnum | P.T. Barnum | loc | ✔ Caption names “P. T. Barnum” |

## marshall

| Metric | baseline | new |
|---|---:|---:|
| Licensed media (real photos/footage) | 11 | 11 |
| Generated maps/charts | 0 | 0 |
| Text cards (no licensed match) | 0 | 0 |
| Gaps (nothing) | 0 | 0 |
| Recovered by gap recovery | 0 | 0 |
| Period violations | 2 | 0 |
| Unverified portraits | 3 | 0 |
| Unrelated people shown | 3 | 0 |
| Portraits with identity evidence | 0 | 5 |
| Modern views labelled | 0 | 3 |
| Distinct visual categories | 3 | 3 |
| Back-to-back same category | 4 | 1 |
| Longest same-category run | 4 | 2 |
| Duplicate media (same file) | 0 | 0 |
| Same work used twice (other file) | 0 | 0 |
| Tragedy imagery used out of context | 0 | 0 |

### marshall · baseline

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 00:00 | portrait | Thurgood Marshall | Thurgood Marshall - Caricature (36692746624) | wikimedia | UNVERIFIED: Shows an object connected with Thurgood Marshall (Caricature), not Thurgood Marshall |
| 00:06 | portrait | Howard University | Gateway, Tangier, by Henry Ossawa Tanner, Howard University collection | wikimedia | UNVERIFIED: Howard University is in the title, but the file shows something named after them; UNRELATED: Shows Henry Ossawa Tanner, who is not part of this story |
| 00:13 | portrait | Charles Hamilton Houston | Houston-family | wikimedia |  |
| 00:20 | portrait | Thurgood Marshall | Thurgood Marshall, attorney for the NAACP | loc |  |
| 00:28 | contextual | arguing cases | Hogarth - Early Christian Arguing his Case in Roman Court (Paul Before | wikimedia | PERIOD: Modern image (2021) for a 1936–1940 passage; UNRELATED: Shows Early Christian Arguing, who is not part of this story |
| 00:34 | place | Supreme Court courthouse | Supreme Court of Nevada in Carson City | wikimedia |  |
| 00:42 | contextual | Justice Earl Warren | Levi Eshkol and Earl Warren 1964 | wikimedia | UNRELATED: Shows Levi Eshkol, who is not part of this story |
| 00:50 | place | New York federal courthouse | Art at Federal Building & U.S. Courthouse, Binghamton, New York | loc |  |
| 00:57 | place | Supreme Court courthouse | Supreme Court and Judicial Department Empire of Japan | wikimedia | PERIOD: Image from 1880 is far older than the 1967 passage |
| 01:04 | contextual | twenty-four | Cosmos cultivars -Twenty-four eyes (24-11-2012) 01s3 | wikimedia |  |
| 01:11 | portrait | Great Hall | New Hall 20130413 110 | wikimedia | UNVERIFIED: Identity not verified: caption does not name Great Hall in full |

### marshall · new

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 00:00 | portrait | Thurgood Marshall | Thurgood Marshall, First African-American Supreme Court Justice | openverse | ✔ Caption names “Thurgood Marshall” |
| 00:06 | place | Washington, D.C. | Library of Congress, Washington, D.C. - c. 1902 | wikimedia |  |
| 00:13 | portrait | Charles Hamilton Houston | Houston-family | wikimedia | ✔ Commons category “Charles Hamilton Houston” |
| 00:20 | portrait | Thurgood Marshall | Thurgood Marshall, attorney for the NAACP | loc | ✔ Caption names “Thurgood Marshall”; ⚠ Photo from 1957; narration is about 1936–1940 |
| 00:28 | archival | Thurgood Marshall 1930s | Thurgood-Marshall | wikimedia |  |
| 00:34 | place | Supreme Court building | Interior of the Supreme Court Building during a session, June 7, 1937 | wikimedia |  |
| 00:42 | portrait | Earl Warren | Earl Warren | openverse | ✔ Caption names “Earl Warren” |
| 00:50 | place | New York federal courthouse | Neo-Classical - New York, NY - US Federal Courthouse (4) | wikimedia | ⚠ Modern view (2025) for a 1961 passage |
| 00:57 | portrait | Lyndon B. Johnson | Lyndon B. Johnson addresses the Nation March 31, 1968 - LBJ Museum C92 | wikimedia | ✔ Caption names “Lyndon B. Johnson” and the file is in Commons category “Lyndon B. Johnson in 1968” |
| 01:04 | archival | Thurgood Marshall 1990s | Official portraits of the 1976 U.S. Supreme Court: Justice Thurgood Ma | loc |  |
| 01:11 | place | Great Hall of the Supreme Court building | Flickr - USCapitol - Supreme Court Interior | wikimedia | ⚠ Modern view (2011) for a 1993 passage |

## apollo

| Metric | baseline | new |
|---|---:|---:|
| Licensed media (real photos/footage) | 11 | 11 |
| Generated maps/charts | 0 | 0 |
| Text cards (no licensed match) | 0 | 0 |
| Gaps (nothing) | 0 | 0 |
| Recovered by gap recovery | 0 | 0 |
| Period violations | 0 | 0 |
| Unverified portraits | 0 | 0 |
| Unrelated people shown | 0 | 0 |
| Portraits with identity evidence | 0 | 3 |
| Modern views labelled | 0 | 0 |
| Distinct visual categories | 4 | 4 |
| Back-to-back same category | 2 | 1 |
| Longest same-category run | 3 | 2 |
| Duplicate media (same file) | 0 | 0 |
| Same work used twice (other file) | 0 | 0 |
| Tragedy imagery used out of context | 0 | 0 |

### apollo · baseline

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | place | Florida | Florida Welcome Center, Yulee, Florida | loc |  |
| 0:07 | portrait | Neil Armstrong | Apollo 11 Crew | wikimedia |  |
| 0:13 | contextual | Three spacecraft | Three Spacecraft | openverse |  |
| 0:18 | portrait | Michael Collins | Michael Collins (S69-31742, restoration) | wikimedia |  |
| 0:26 | place | Sea of Tranquility | Saturn Apollo Program | nasa |  |
| 0:33 | portrait | Neil Armstrong | Neil Armstrong pose | wikimedia |  |
| 0:40 | contextual | experiments | Invasion of the Bee girls | archive |  |
| 0:47 | contextual | television | View of the earth transmitted during live televition transmission Apol | nasa |  |
| 0:53 | contextual | twenty-one hours | Pitcairn, Pennsylvania. Twins Amy and Mary Rose Lindich, twenty-one, e | loc |  |
| 0:59 | place | Pacific Ocean | NASA Videographer of the Year 2019 KSC LRaT entry; UAS aerial imagery  | nasa |  |
| 1:06 | archival | Kennedy Space Center | Rows of men seated at computer terminals in control room 1 of the Laun | loc |  |

### apollo · new

| Time | Category | Concept | Pick | Source | Flags |
|---|---|---|---|---|---|
| 0:00 | archival | Apollo 11 launch 1969 | Apollo Director Phillips Monitors Apollo 11 Pre-Launch Activities | wikimedia |  |
| 0:07 | portrait | Neil Armstrong | Neil Armstrong’s Years as a NASA Pilot | nasa | ✔ Caption names “Neil Armstrong” and the file is in Commons category “Neil Armstrong” |
| 0:13 | contextual | Three spacecraft | Apollo 11 Mobile Quarantine Facility unloaded from C-141 | wikimedia |  |
| 0:18 | portrait | Michael Collins | Apollo 11 Crew | wikimedia | ✔ Caption names “Michael Collins” and the file is in Commons category “Michael Collins in 1969” |
| 0:26 | archival | Apollo 11 landing 1969 | Lunar Landing Site 2 - Comparisons with Size of Various Metropolitan A | nasa |  |
| 0:33 | portrait | Neil Armstrong | Neil Armstrong standing at Langley | wikimedia | ✔ Caption names “Neil Armstrong” and the file is in Commons category “Neil Armstrong in 1970” |
| 0:40 | contextual | experiments | Components of the Early Apollo Scientific Experiments Package (EASEP) | nasa |  |
| 0:47 | contextual | television | HQ-194, Eagle Has Landed: The Flight of Apollo 11 | nasa |  |
| 0:53 | archival | Apollo 11 launch 1969 | Saturn Apollo Program | nasa |  |
| 0:59 | place | Pacific Ocean | The Breakers, Pacific Ocean | loc |  |
| 1:06 | contextual | quarantine | Mobile Quarantine Facility (MQF) - Ellington AFB (EAFB), TX | nasa |  |

