cmake_minimum_required(VERSION 3.16)
project(yazit-comm-lib VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# yazit-channel: header-only IChannel interface. Generated service code depends
# only on this target, so any transport that implements yazit::IChannel works.
add_library(yazit-channel INTERFACE)
target_include_directories(yazit-channel INTERFACE
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)
target_compile_features(yazit-channel INTERFACE cxx_std_17)

# yazit-comm: bundled TCP implementation (TcpClientChannel, TcpServerChannel).
add_library(yazit-comm STATIC
    src/TcpClientChannel.cpp
    src/TcpServerChannel.cpp
)
target_link_libraries(yazit-comm PUBLIC yazit-channel)

if(WIN32)
    target_link_libraries(yazit-comm PRIVATE ws2_32)
endif()

# Install rules
include(GNUInstallDirs)
install(TARGETS yazit-channel yazit-comm
    ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR}
)
install(DIRECTORY include/
    DESTINATION ${CMAKE_INSTALL_INCLUDEDIR}
)
