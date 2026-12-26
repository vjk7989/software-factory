//! Factory desktop: the window of the factory service.
//!
//! `FACTORY_CONFIG` names the service's config, `FACTORY_DATA` its data folder
//! and `FACTORY_SERVICE_DIR` where it is (a development build knows).

mod app;
#[cfg(feature = "shots")]
mod drive;
mod model;
mod screens;
mod settings;

use factory_ui::{Assets, brand, tokens};
use gpui::{AppContext as _, TitlebarOptions, WindowBounds, WindowOptions, size};

fn main() {
    gpui_platform::application()
        .with_assets(Assets)
        .run(|cx: &mut gpui::App| {
            factory_ui::init(cx);
            let bounds = size(tokens::layout::WINDOW_WIDTH, tokens::layout::WINDOW_HEIGHT);
            let options = WindowOptions {
                window_bounds: Some(WindowBounds::centered(bounds, cx)),
                titlebar: Some(TitlebarOptions {
                    title: Some(brand::NAME.into()),
                    ..Default::default()
                }),
                app_id: Some(brand::BUNDLE_ID.into()),
                ..Default::default()
            };
            let mut app = None;
            cx.open_window(options, |window, cx| {
                let view = cx.new(|cx| app::App::new(window, cx));
                #[cfg(feature = "shots")]
                drive::start(view.clone(), window, cx);
                app = Some(view.clone());
                factory_ui::window_root(view, window, cx)
            })
            .expect("cannot open the window");
            let app = app.expect("the window has its view");
            // The window goes first; ending the service can take seconds.
            cx.on_window_closed(move |cx, _| {
                if !cx.windows().is_empty() {
                    return;
                }
                let service = app.update(cx, |app, _| app.stop());
                cx.spawn(async move |cx| {
                    let ended = cx.background_executor().spawn(async move { drop(service) });
                    ended.await;
                    cx.update(|cx| cx.quit());
                })
                .detach();
            })
            .detach();
            cx.activate(true);
        });
}
