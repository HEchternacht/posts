MEDIA COMMANDS:
  node posts.mjs media find image|video|sound|music <english words> [--source wikimedia|openverse|nasa|archive|tmdb|freesound|pixabay] [--min s --max s]   (--min/--max = clip or sound SECONDS, not a result count)
  node posts.mjs media grab <result#> --id <id> --project <project>          (download a find result, with its credit)
  node posts.mjs media fetch <project> <url> --id <id> [--from s --to s] --credit "..."   (a direct image URL, or a video page via yt-dlp)
  node posts.mjs media find image "<movie or series title>" --source tmdb    (posters and stills)
  node posts.mjs media reuse <project> <other project>:<id> [--id new]       (a file another project already has)
  node posts.mjs media drop <project> <id>                                   (one you will not use: entry + file)
Each writes projects/<project>/media/<id>.<ext> and the research.yaml media: entry (file, credit, source).
