# Runs in its own network-disabled R process, with a temporary package tree.
args <- commandArgs(trailingOnly = TRUE)
setwd(args[[1]])
if (!requireNamespace("pkgdown", quietly = TRUE)) {
  stop(
    "This article needs pkgdown in the local preview R library.",
    call. = FALSE
  )
}

# Include the snapshot itself so a missing or damaged asset forces a rebuild.
theme_key <- function(source, snapshot) {
  files <- function(path) {
    list.files(path, recursive = TRUE, all.files = TRUE, full.names = TRUE)
  }
  libraries <- find.package(c(
    "pkgdown",
    "bslib",
    "sass",
    "fontawesome",
    "htmltools"
  ))
  hashes <- tools::md5sum(c(
    "DESCRIPTION",
    "_pkgdown.yml",
    files("pkgdown"),
    file.path(libraries, "DESCRIPTION"),
    files(snapshot)
  ))
  if (anyNA(hashes)) {
    stop("Cannot check preview assets.")
  }
  c(encodeString(source), paste(encodeString(names(hashes)), hashes))
}

prepare_site <- function(pkg) {
  cache <- Sys.getenv("RMD_THEME_CACHE")
  source <- Sys.getenv("RMD_ARTICLE")
  Sys.unsetenv(c("RMD_THEME_CACHE", "RMD_ARTICLE"))
  # Custom templates and Sass imports can depend on files outside the copied tree.
  if (
    !dir.exists(cache) ||
      !nzchar(source) ||
      pkg$bs_version != 5 ||
      !is.null(pkg$meta$template$package) ||
      file.exists("pkgdown/extra.scss")
  ) {
    return(invisible(NULL))
  }
  snapshot <- file.path(cache, "assets")
  key <- file.path(cache, "key")
  # Restore to a staging directory. A failed copy must leave build_article()
  # with an empty destination, never a partially initialized site.
  restored <- tryCatch(
    {
      if (
        file.exists(key) &&
          identical(readLines(key), theme_key(source, snapshot))
      ) {
        staged <- tempfile(tmpdir = ".")
        fs::dir_copy(snapshot, staged)
        fs::dir_create(dirname(pkg$dst_path))
        file.rename(staged, pkg$dst_path)
      } else {
        FALSE
      }
    },
    error = function(e) FALSE
  )
  if (restored) {
    return(invisible(NULL))
  }

  # init_site() is the same first step build_article() takes on an empty site.
  # Snapshot it before knitting so no page or chunk output enters the cache.
  pkgdown::init_site(pkg)
  tryCatch(
    {
      unlink(key)
      unlink(snapshot, recursive = TRUE)
      fs::dir_copy(pkg$dst_path, snapshot)
      writeLines(theme_key(source, snapshot), key)
    },
    error = function(e) NULL
  )
}

preview <- function(file) {
  # Keep output local even if the project normally publishes elsewhere.
  pkg <- pkgdown::as_pkgdown(
    ".",
    override = list(
      # The temporary package contains just this article. Ignore the full site index.
      articles = NULL,
      template = list("math-rendering" = "mathml"),
      destination = "site",
      development = list(destination = "dev")
    )
  )
  prepare_site(pkg)
  article <- file.path("articles", tools::file_path_sans_ext(file))
  html <- pkgdown::build_article(
    article,
    pkg = pkg,
    new_process = FALSE,
    pandoc_args = args[-c(1, 2)]
  )
  page <- xml2::read_html(html, encoding = "UTF-8", options = "NONET")
  xml2::xml_set_attr(xml2::xml_root(page), "data-rmd-preview", "pkgdown")

  # Only embed assets produced inside this temporary site's output directory.
  asset <- function(ref) {
    path <- normalizePath(
      file.path(dirname(html), utils::URLdecode(ref)),
      mustWork = TRUE
    )
    if (!startsWith(path, paste0(normalizePath(pkg$dst_path), "/"))) {
      stop("Preview asset outside the temporary site.", call. = FALSE)
    }
    path
  }
  for (link in xml2::xml_find_all(page, "//link[@rel='stylesheet']")) {
    href <- xml2::xml_attr(link, "href")
    if (
      !grepl(
        "^\\.\\./(deps/bootstrap-[0-9.]+/bootstrap\\.min\\.css|extra\\.css)$",
        href
      )
    ) {
      next
    }
    css <- paste(
      readLines(asset(href), warn = FALSE, encoding = "UTF-8"),
      collapse = "\n"
    )
    xml2::xml_add_sibling(link, "style", gsub("</", "<\\/", css, fixed = TRUE))
  }
  xml2::xml_remove(xml2::xml_find_all(page, "//link | //script"))
  for (image in xml2::xml_find_all(page, "//img[@src]")) {
    src <- xml2::xml_attr(image, "src")
    if (startsWith(src, "data:image/")) {
      next
    }
    if (grepl("^([a-zA-Z]+:|/)", src)) {
      xml2::xml_set_attr(image, "src", NULL)
    } else {
      xml2::xml_set_attr(image, "src", knitr::image_uri(asset(src)))
    }
  }
  cat(as.character(page))
}
preview(args[[2]])
