//! Starts the local TypeScript service and talks to it. The token it hands us stays in memory:
//! it is never put in Debug output, errors or logs.

mod http;
mod service;
mod types;

pub use http::{Change, Client, Events};
pub use service::{Options, Service};
pub use types::*;

#[derive(Debug, Clone, PartialEq)]
pub enum Error {
    /// No usable Node.
    Node(String),
    /// The service did not start.
    Start(String),
    /// The service could not be reached, or did not answer in time.
    Io(String),
    /// 400 or 409: the service refused the request, with its reason.
    Refused(String),
    /// 401.
    Unauthorized,
    /// Any other error reply, with the service's message.
    Status(u16, String),
    /// A reply we could not read.
    Protocol(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Node(m) | Error::Start(m) => f.write_str(m),
            Error::Io(m) => write!(f, "cannot reach the service: {m}"),
            Error::Refused(reason) => write!(f, "refused: {reason}"),
            Error::Unauthorized => f.write_str("the service did not accept our sign-in"),
            Error::Status(code, m) => write!(f, "the service answered {code}: {m}"),
            Error::Protocol(m) => write!(f, "unreadable reply from the service: {m}"),
        }
    }
}

impl std::error::Error for Error {}
