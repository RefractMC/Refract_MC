//! Instance server list (servers.dat NBT) + server status ping (TCP Server List
//! Ping). Port of the mc.servers / mc.pingServer IPC handlers.

use crate::instances;
use crate::{paths, persistence};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

#[derive(Deserialize)]
struct ServersDat {
    servers: Option<Vec<ServerEntry>>,
}

#[derive(Deserialize)]
struct ServerEntry {
    name: Option<String>,
    ip: Option<String>,
    icon: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedServer {
    id: String,
    name: String,
    ip: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    minecraft_version: Option<String>,
    updated_at: i64,
}

#[derive(Default, Deserialize, Serialize)]
struct LinkedServerStore {
    #[serde(default = "store_version")]
    version: u32,
    #[serde(default)]
    instances: HashMap<String, Vec<LinkedServer>>,
}

fn store_version() -> u32 {
    1
}

fn linked_servers_path() -> PathBuf {
    paths::data_dir().join("linked-servers.json")
}

fn empty_linked_store() -> LinkedServerStore {
    LinkedServerStore {
        version: store_version(),
        ..LinkedServerStore::default()
    }
}

fn linked_for_instance(instance_id: &str) -> Result<Vec<LinkedServer>, String> {
    // Linked records are kept outside Minecraft's NBT file.
    Ok(
        persistence::read_json(&linked_servers_path(), empty_linked_store)?
            .instances
            .remove(instance_id)
            .unwrap_or_default(),
    )
}

fn normalize_server_address(raw: &str) -> Result<String, String> {
    let value = raw.trim();
    if value.is_empty()
        || value.len() > 255
        || !value.is_ascii()
        || value.chars().any(char::is_whitespace)
        || value.contains("//")
        || value.contains(['/', '\\', '@', '?', '#'])
    {
        return Err("Enter a valid Minecraft server address.".into());
    }

    if let Some(bracketed) = value.strip_prefix('[') {
        let Some((host, suffix)) = bracketed.split_once(']') else {
            return Err("Enter a valid bracketed IPv6 server address.".into());
        };
        if host.parse::<std::net::Ipv6Addr>().is_err() {
            return Err("Enter a valid bracketed IPv6 server address.".into());
        }
        if suffix.is_empty() {
            return Ok(value.to_ascii_lowercase());
        }
        let Some(port) = suffix.strip_prefix(':') else {
            return Err("Enter a valid bracketed IPv6 server address.".into());
        };
        if port.parse::<u16>().ok().filter(|port| *port > 0).is_none() {
            return Err("Server ports must be between 1 and 65535.".into());
        }
        return Ok(value.to_ascii_lowercase());
    }

    if value.matches(':').count() > 1 {
        return Err("IPv6 addresses must be wrapped in brackets.".into());
    }
    if let Some((host, port)) = value.rsplit_once(':') {
        if host.is_empty() {
            return Err("Enter a valid Minecraft server address.".into());
        }
        if port.parse::<u16>().ok().filter(|port| *port > 0).is_none() {
            return Err("Server ports must be between 1 and 65535.".into());
        }
    }
    Ok(value.to_ascii_lowercase())
}

fn normalize_server_name(raw: &str) -> Result<String, String> {
    let value = raw.trim();
    if value.is_empty() || value.chars().count() > 80 || value.chars().any(char::is_control) {
        return Err("Server names must be between 1 and 80 characters.".into());
    }
    Ok(value.to_string())
}

fn normalize_minecraft_version(raw: Option<String>) -> Result<Option<String>, String> {
    let Some(raw) = raw else { return Ok(None) };
    let value = raw.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if value.len() > 32
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
    {
        return Err("The invite contains an invalid Minecraft version.".into());
    }
    Ok(Some(value.to_string()))
}

/// Parse the instance's servers.dat (uncompressed NBT) into the saved server
fn merge_linked_servers(mut servers: Vec<Value>, linked_servers: Vec<LinkedServer>) -> Vec<Value> {
    let mut addresses: HashSet<String> = servers
        .iter()
        .filter_map(|server| server.get("ip").and_then(Value::as_str))
        .map(str::to_ascii_lowercase)
        .collect();
    for linked in linked_servers {
        let address = linked.ip.to_ascii_lowercase();
        if !addresses.insert(address) {
            if let Some(server) = servers.iter_mut().find(|server| {
                server
                    .get("ip")
                    .and_then(Value::as_str)
                    .is_some_and(|ip| ip.eq_ignore_ascii_case(&linked.ip))
            }) {
                server["linked"] = json!(true);
                server["linkId"] = json!(linked.id);
                server["minecraftVersion"] = json!(linked.minecraft_version);
                server["updatedAt"] = json!(linked.updated_at);
            }
            continue;
        }
        servers.push(json!({
            "name": linked.name,
            "ip": linked.ip,
            "linked": true,
            "linkId": linked.id,
            "minecraftVersion": linked.minecraft_version,
            "updatedAt": linked.updated_at,
        }));
    }
    servers
}

/// list. Returns `[{ name, ip, icon? }]`.
#[tauri::command]
pub fn mc_servers(instance_id: String) -> Result<Vec<Value>, String> {
    let path = instances::game_dir(&instance_id)?.join("servers.dat");
    let parsed = std::fs::read(&path)
        .ok()
        .and_then(|bytes| fastnbt::from_bytes::<ServersDat>(&bytes).ok());
    let servers: Vec<Value> = parsed
        .and_then(|value| value.servers)
        .unwrap_or_default()
        .into_iter()
        .map(|server| {
            let mut value = json!({
                "name": server.name.unwrap_or_default(),
                "ip": server.ip.unwrap_or_default(),
            });
            if let Some(icon) = server.icon {
                value["icon"] = json!(icon);
            }
            value
        })
        .collect();

    Ok(merge_linked_servers(
        servers,
        linked_for_instance(&instance_id)?,
    ))
}

#[tauri::command]
pub fn linked_servers(instance_id: String) -> Result<Vec<LinkedServer>, String> {
    if instances::get_instance_by_id(instance_id.clone())?.is_none() {
        return Err(format!("Instance not found: {instance_id}"));
    }
    linked_for_instance(&instance_id)
}

#[tauri::command]
pub fn link_server(
    instance_id: String,
    id: Option<String>,
    name: String,
    ip: String,
    minecraft_version: Option<String>,
) -> Result<LinkedServer, String> {
    let owner = instance_id.clone();
    crate::operations::run_sync(&owner, crate::operations::Kind::Mutation, || {
        link_server_owned(instance_id, id, name, ip, minecraft_version)
    })
}

fn link_server_owned(
    instance_id: String,
    id: Option<String>,
    name: String,
    ip: String,
    minecraft_version: Option<String>,
) -> Result<LinkedServer, String> {
    if instances::get_instance_by_id(instance_id.clone())?.is_none() {
        return Err(format!("Instance not found: {instance_id}"));
    }
    let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    if id.is_empty()
        || id.len() > 96
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("The invite contains an invalid link ID.".into());
    }
    let server = LinkedServer {
        id,
        name: normalize_server_name(&name)?,
        ip: normalize_server_address(&ip)?,
        minecraft_version: normalize_minecraft_version(minecraft_version)?,
        updated_at: chrono::Utc::now().timestamp_millis(),
    };
    persistence::update_json(&linked_servers_path(), empty_linked_store, |store| {
        let servers = store.instances.entry(instance_id).or_default();
        servers.retain(|existing| existing.id != server.id && existing.ip != server.ip);
        servers.push(server.clone());
        Ok(server)
    })
}

#[tauri::command]
pub fn unlink_server(instance_id: String, id: String) -> Result<(), String> {
    let owner = instance_id.clone();
    crate::operations::run_sync(&owner, crate::operations::Kind::Mutation, || {
        instances::resolve_instance_dir(&instance_id)?;
        persistence::update_json(&linked_servers_path(), empty_linked_store, |store| {
            if let Some(servers) = store.instances.get_mut(&instance_id) {
                servers.retain(|server| server.id != id);
                if servers.is_empty() {
                    store.instances.remove(&instance_id);
                }
            }
            Ok(())
        })
    })
}

// ── Server List Ping (TCP) ───────────────────────────────────────────────────

fn write_varint(buf: &mut Vec<u8>, value: i32) {
    let mut v = value as u32;
    loop {
        let mut byte = (v & 0x7F) as u8;
        v >>= 7;
        if v != 0 {
            byte |= 0x80;
        }
        buf.push(byte);
        if v == 0 {
            break;
        }
    }
}

async fn read_varint(reader: &mut (impl AsyncRead + Unpin)) -> io::Result<i32> {
    let mut value = 0u32;
    for shift in (0..=28).step_by(7) {
        let byte = reader.read_u8().await?;
        if shift == 28 && byte > 0x0f {
            break;
        }
        value |= u32::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value as i32);
        }
    }
    Err(io::Error::new(io::ErrorKind::InvalidData, "invalid VarInt"))
}

fn write_string(buf: &mut Vec<u8>, s: &str) {
    write_varint(buf, s.len() as i32);
    buf.extend_from_slice(s.as_bytes());
}

fn packet(id: i32, body: &[u8]) -> Vec<u8> {
    let mut inner = Vec::new();
    write_varint(&mut inner, id);
    inner.extend_from_slice(body);
    let mut out = Vec::new();
    write_varint(&mut out, inner.len() as i32);
    out.extend_from_slice(&inner);
    out
}

const STATUS_TIMEOUT: Duration = Duration::from_secs(5);
// Leave room for the full vanilla response string, including its UTF-8 encoding
// and packet headers.
const MAX_STATUS_FRAME: usize = 128 * 1024;

#[derive(Deserialize)]
struct StatusResponse {
    players: Option<PlayerCounts>,
}

#[derive(Default, Deserialize)]
struct PlayerCounts {
    online: Option<u32>,
    max: Option<u32>,
}

async fn read_status(reader: &mut (impl AsyncRead + Unpin)) -> io::Result<PlayerCounts> {
    let frame_len = read_varint(reader).await? as usize;
    if !(3..=MAX_STATUS_FRAME).contains(&frame_len) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid status frame length",
        ));
    }

    let mut frame = vec![0; frame_len];
    reader.read_exact(&mut frame).await?;
    let mut payload = frame.as_slice();
    if read_varint(&mut payload).await? != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unexpected status packet ID",
        ));
    }
    let json_len = read_varint(&mut payload).await? as usize;
    if json_len == 0 || json_len != payload.len() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid status JSON length",
        ));
    }

    let response: StatusResponse = serde_json::from_slice(payload)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok(response.players.unwrap_or_default())
}

async fn ping(host: &str, port: u16, timeout: Duration) -> io::Result<(PlayerCounts, u128)> {
    tokio::time::timeout(timeout, async {
        let addr = tokio::net::lookup_host((host, port))
            .await?
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "could not resolve host"))?;
        let mut stream = TcpStream::connect(addr).await?;

        let mut handshake = Vec::new();
        write_varint(&mut handshake, -1); // protocol version (unknown)
        write_string(&mut handshake, host);
        handshake.extend_from_slice(&port.to_be_bytes());
        write_varint(&mut handshake, 1); // next state is status

        let start = Instant::now();
        stream.write_all(&packet(0x00, &handshake)).await?;
        stream.write_all(&packet(0x00, &[])).await?;
        let counts = read_status(&mut stream).await?;
        Ok((counts, start.elapsed().as_millis()))
    })
    .await
    .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "server status deadline exceeded"))?
}

fn status_address(address: &str) -> (&str, u16) {
    const DEFAULT_PORT: u16 = 25565;
    if let Some((host, suffix)) = address.strip_prefix('[').and_then(|s| s.split_once(']')) {
        let port = suffix.strip_prefix(':').and_then(|s| s.parse().ok());
        return (host, port.unwrap_or(DEFAULT_PORT));
    }
    if let Some((host, port)) = address.rsplit_once(':') {
        if let Ok(port) = port.parse() {
            return (host, port);
        }
    }
    (address, DEFAULT_PORT)
}

/// Ping a server's status (players online/max + latency). Null on failure.
#[tauri::command]
pub async fn ping_server(ip: String) -> Option<Value> {
    let address = normalize_server_address(&ip).ok()?;
    let (host, port) = status_address(&address);
    let (counts, latency_ms) = ping(host, port, STATUS_TIMEOUT).await.ok()?;
    Some(json!({
        "online": counts.online.unwrap_or_default(),
        "max": counts.max.unwrap_or_default(),
        "latencyMs": latency_ms as u64,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status_packet(id: i32, json: &[u8]) -> Vec<u8> {
        let mut body = Vec::new();
        write_varint(&mut body, json.len() as i32);
        body.extend_from_slice(json);
        packet(id, &body)
    }

    fn test_runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    #[test]
    fn status_reads_counts_and_allows_hidden_player_info() {
        test_runtime().block_on(async {
            let frame = status_packet(
                0,
                br#"{"players":{"online":2,"max":20,"sample":[]},"description":{"text":"hi"}}"#,
            );
            let counts = read_status(&mut frame.as_slice()).await.unwrap();
            assert_eq!((counts.online, counts.max), (Some(2), Some(20)));

            let frame = status_packet(0, br#"{"description":"hi"}"#);
            let counts = read_status(&mut frame.as_slice()).await.unwrap();
            assert_eq!((counts.online, counts.max), (None, None));
        });
    }

    #[test]
    fn status_rejects_invalid_frames() {
        test_runtime().block_on(async {
            let mut oversized = Vec::new();
            write_varint(&mut oversized, MAX_STATUS_FRAME as i32 + 1);
            let mut truncated = status_packet(0, b"{}");
            truncated.pop();
            for (name, frame) in [
                ("wrong packet ID", status_packet(1, b"{}")),
                ("JSON shorter than declared", packet(0, &[3, b'{', b'}'])),
                ("JSON longer than declared", packet(0, &[1, b'{', b'}'])),
                ("oversized frame", oversized),
                ("truncated frame", truncated),
                ("overflowing VarInt", vec![0x80, 0x80, 0x80, 0x80, 0x10]),
                (
                    "negative player count",
                    status_packet(0, br#"{"players":{"online":-1}}"#),
                ),
                ("invalid JSON", status_packet(0, b"{]")),
            ] {
                assert!(
                    read_status(&mut frame.as_slice()).await.is_err(),
                    "accepted {name}"
                );
            }
        });
    }

    #[test]
    fn ping_deadline_covers_incomplete_replies() {
        test_runtime().block_on(async {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let (sent, mut received) = tokio::sync::oneshot::channel();
            let server = tokio::spawn(async move {
                let (mut stream, _) = listener.accept().await.unwrap();
                let handshake_len = read_varint(&mut stream).await.unwrap() as usize;
                let mut requests = vec![0; handshake_len + 2];
                stream.read_exact(&mut requests).await.unwrap();
                assert_eq!(&requests[handshake_len..], &[1, 0]);

                stream.write_all(&[4, 0]).await.unwrap();
                sent.send(()).unwrap();
                std::future::pending::<()>().await;
            });

            let result = ping("127.0.0.1", port, Duration::from_millis(250)).await;
            assert!(matches!(result, Err(e) if e.kind() == io::ErrorKind::TimedOut));
            assert!(
                received.try_recv().is_ok(),
                "peer never sent the partial reply"
            );
            server.abort();
        });
    }

    #[test]
    fn splits_normalized_status_addresses() {
        assert_eq!(
            status_address("play.example.com"),
            ("play.example.com", 25565)
        );
        assert_eq!(status_address("localhost:24454"), ("localhost", 24454));
        assert_eq!(status_address("[::1]"), ("::1", 25565));
        assert_eq!(status_address("[::1]:24454"), ("::1", 24454));
    }

    #[test]
    fn accepts_minecraft_server_addresses() {
        assert_eq!(
            normalize_server_address("Play.Example.COM").unwrap(),
            "play.example.com"
        );
        assert_eq!(
            normalize_server_address("localhost:25565").unwrap(),
            "localhost:25565"
        );
        assert_eq!(
            normalize_server_address("[::1]:25565").unwrap(),
            "[::1]:25565"
        );
    }

    #[test]
    fn merges_linked_metadata_into_an_existing_saved_server() {
        let linked = LinkedServer {
            id: "server-link".into(),
            name: "Linked name".into(),
            ip: "play.example.com".into(),
            minecraft_version: Some("1.21.1".into()),
            updated_at: 42,
        };
        let merged = merge_linked_servers(
            vec![json!({ "name": "Saved name", "ip": "Play.Example.COM" })],
            vec![linked],
        );

        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0]["name"], "Saved name");
        assert_eq!(merged[0]["linked"], true);
        assert_eq!(merged[0]["linkId"], "server-link");
        assert_eq!(merged[0]["minecraftVersion"], "1.21.1");
    }

    #[test]
    fn rejects_urls_and_unsafe_addresses() {
        for address in [
            "https://example.com",
            "user@example.com",
            "example.com/path",
            "example.com:0",
            "example.com:70000",
            "2001:db8::1",
            "[::1]:0",
            "[::1]:70000",
            "[not-ipv6]:25565",
        ] {
            assert!(
                normalize_server_address(address).is_err(),
                "accepted {address}"
            );
        }
    }
}
