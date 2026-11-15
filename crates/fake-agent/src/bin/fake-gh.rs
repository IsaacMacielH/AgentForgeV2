//! CLI simulada de GitHub (`fake-gh`) para pruebas de AgentForge.
//!
//! Imita las respuestas de `gh` sin conexión de red ni credenciales reales.
//! Soporta `auth status`, `repo view`, `issue list`, `pr list`, `issue view`, `pr view`
//! y `pr create` (lee stdin, lo anota en `AF_FAKE_GH_RECORD` y devuelve una URL falsa).

use std::path::{Path, PathBuf};

fn record(path: &Path, argv: &[String], cwd: &Path, stdin: Option<&str>) {
    #[derive(serde::Serialize)]
    struct Record<'a> {
        argv: &'a [String],
        cwd: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        stdin: Option<&'a str>,
    }
    let rec = Record {
        argv,
        cwd: cwd.to_string_lossy().into_owned(),
        stdin,
    };
    if let Ok(mut line) = serde_json::to_string(&rec) {
        line.push('\n');
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
    }
}

fn parse_repo_url(url: &str) -> Option<(String, String)> {
    let idx = url.find("github.com")?;
    let after = &url[idx + "github.com".len()..];
    let path = after
        .strip_prefix(':')
        .or_else(|| after.strip_prefix('/'))?;
    let path = path.strip_suffix(".git").unwrap_or(path);
    let parts: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 {
        let owner = parts[0];
        let name = parts[1];
        let name_with_owner = format!("{owner}/{name}");
        let full_url = format!("https://github.com/{owner}/{name}");
        return Some((name_with_owner, full_url));
    }
    None
}

fn parse_repo_string(s: &str) -> Option<(String, String)> {
    if let Some(repo) = parse_repo_url(s) {
        return Some(repo);
    }
    let parts: Vec<&str> = s.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() == 2 {
        let owner = parts[0];
        let name = parts[1].strip_suffix(".git").unwrap_or(parts[1]);
        let name_with_owner = format!("{owner}/{name}");
        let full_url = format!("https://github.com/{owner}/{name}");
        return Some((name_with_owner, full_url));
    }
    None
}

fn parse_git_config(content: &str) -> Option<(String, String)> {
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("url") {
            let rest = rest.trim();
            if let Some(url_str) = rest.strip_prefix('=') {
                let url = url_str.trim();
                if let Some(repo) = parse_repo_url(url) {
                    return Some(repo);
                }
            }
        }
    }
    None
}

fn find_git_remote(cwd: &Path) -> Option<(String, String)> {
    if let Some(var) = std::env::var("AF_FAKE_GH_REPO")
        .ok()
        .filter(|v| !v.is_empty())
    {
        return parse_repo_string(&var);
    }

    let mut dir = cwd.to_path_buf();
    loop {
        let git_entry = dir.join(".git");
        if git_entry.is_dir() {
            let config_path = git_entry.join("config");
            if let Some(repo) = std::fs::read_to_string(&config_path)
                .ok()
                .and_then(|c| parse_git_config(&c))
            {
                return Some(repo);
            }
        } else if git_entry.is_file() {
            let content = std::fs::read_to_string(&git_entry).unwrap_or_default();
            for line in content.lines() {
                if let Some(rest) = line.strip_prefix("gitdir:") {
                    let gitdir_path = rest.trim();
                    let target = if Path::new(gitdir_path).is_absolute() {
                        PathBuf::from(gitdir_path)
                    } else {
                        dir.join(gitdir_path)
                    };
                    let config_path = target.join("config");
                    if let Some(repo) = std::fs::read_to_string(&config_path)
                        .ok()
                        .and_then(|c| parse_git_config(&c))
                    {
                        return Some(repo);
                    }
                    let common_config = target.join("commondir");
                    if let Ok(common) = std::fs::read_to_string(&common_config) {
                        let common_dir = target.join(common.trim()).join("config");
                        if let Some(repo) = std::fs::read_to_string(&common_dir)
                            .ok()
                            .and_then(|c| parse_git_config(&c))
                        {
                            return Some(repo);
                        }
                    }
                }
            }
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));

    let cmd1 = args.first().map(String::as_str).unwrap_or("");
    let cmd2 = args.get(1).map(String::as_str).unwrap_or("");

    if cmd1 == "pr" && cmd2 == "create" {
        // Se registra tras leer stdin para incluir el cuerpo.
    } else if let Some(record_path) =
        std::env::var_os("AF_FAKE_GH_RECORD").filter(|p| !p.is_empty())
    {
        record(&PathBuf::from(record_path), &args, &cwd, None);
    }

    match (cmd1, cmd2) {
        ("auth", "status") => {
            if std::env::var("AF_FAKE_GH_AUTH").as_deref() == Ok("0") {
                eprintln!(
                    "You are not logged in to any GitHub hosts. Run gh auth login to authenticate."
                );
                std::process::exit(1);
            }
            println!("Logged in to github.com account octocat");
            std::process::exit(0);
        }
        ("repo", "view") => match find_git_remote(&cwd) {
            Some((name, url)) => {
                let json = serde_json::json!({
                    "nameWithOwner": name,
                    "url": url
                });
                println!("{json}");
                std::process::exit(0);
            }
            None => {
                eprintln!(
                    "fatal: not a git repository (or any of the parent directories) or no git remotes"
                );
                std::process::exit(1);
            }
        },
        ("issue", "list") => {
            let json = serde_json::json!([
                {
                    "number": 12,
                    "title": "Issue doce",
                    "state": "OPEN",
                    "author": { "login": "alice" },
                    "labels": [],
                    "updatedAt": "2026-11-15T10:00:00Z",
                    "url": "https://github.com/acme/widgets/issues/12"
                },
                {
                    "number": 13,
                    "title": "Issue trece",
                    "state": "OPEN",
                    "author": { "login": "bob" },
                    "labels": [],
                    "updatedAt": "2026-11-15T11:00:00Z",
                    "url": "https://github.com/acme/widgets/issues/13"
                }
            ]);
            println!("{json}");
            std::process::exit(0);
        }
        ("pr", "list") => {
            let json = serde_json::json!([
                {
                    "number": 8,
                    "title": "PR ocho",
                    "state": "OPEN",
                    "isDraft": false,
                    "author": { "login": "charlie" },
                    "updatedAt": "2026-11-15T09:00:00Z",
                    "url": "https://github.com/acme/widgets/pull/8",
                    "headRefName": "feature-8",
                    "baseRefName": "main"
                },
                {
                    "number": 9,
                    "title": "PR nueve",
                    "state": "OPEN",
                    "isDraft": true,
                    "author": { "login": "diana" },
                    "updatedAt": "2026-11-15T09:30:00Z",
                    "url": "https://github.com/acme/widgets/pull/9",
                    "headRefName": "feature-9",
                    "baseRefName": "main"
                }
            ]);
            println!("{json}");
            std::process::exit(0);
        }
        ("issue", "view") => {
            let num = args.get(2).map(String::as_str).unwrap_or("");
            if num == "12" {
                let json = serde_json::json!({
                    "number": 12,
                    "title": "Issue doce",
                    "body": "Cuerpo del issue doce",
                    "state": "OPEN",
                    "author": { "login": "alice" },
                    "url": "https://github.com/acme/widgets/issues/12",
                    "comments": [
                        { "body": "Primer comentario" },
                        { "body": "Segundo comentario" }
                    ]
                });
                println!("{json}");
                std::process::exit(0);
            } else {
                eprintln!("issue not found: {num}");
                std::process::exit(1);
            }
        }
        ("pr", "view") | ("pull", "view") => {
            let num = args.get(2).map(String::as_str).unwrap_or("");
            if num == "8" {
                let json = serde_json::json!({
                    "number": 8,
                    "title": "PR ocho",
                    "body": "Cuerpo de la PR ocho",
                    "state": "OPEN",
                    "author": { "login": "charlie" },
                    "url": "https://github.com/acme/widgets/pull/8",
                    "comments": [],
                    "headRefName": "feature-8",
                    "baseRefName": "main"
                });
                println!("{json}");
                std::process::exit(0);
            } else {
                eprintln!("pull request not found: {num}");
                std::process::exit(1);
            }
        }
        ("pr", "create") => {
            if std::env::var("AF_FAKE_GH_AUTH").as_deref() == Ok("0") {
                eprintln!(
                    "You are not logged in to any GitHub hosts. Run gh auth login to authenticate."
                );
                std::process::exit(1);
            }
            let mut body = String::new();
            let _ = std::io::Read::read_to_string(&mut std::io::stdin(), &mut body);
            if let Some(record_path) =
                std::env::var_os("AF_FAKE_GH_RECORD").filter(|p| !p.is_empty())
            {
                record(&PathBuf::from(record_path), &args, &cwd, Some(&body));
            }
            let (name, _url) = find_git_remote(&cwd)
                .unwrap_or_else(|| ("owner/repo".into(), "https://github.com/owner/repo".into()));
            println!("https://github.com/{name}/pull/1");
            std::process::exit(0);
        }
        _ => {
            eprintln!("fake-gh: unknown command: {}", args.join(" "));
            std::process::exit(1);
        }
    }
}
