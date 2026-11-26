cmake_minimum_required(VERSION 3.16)
project(idl-comm-lib VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(idl-comm STATIC
    src/TcpClientChannel.cpp
    src/TcpServerChannel.cpp
)

target_include_directories(idl-comm PUBLIC
    $<BUILD_INTERFACE:${CMAKE_CURRENT_SOURCE_DIR}/include>
    $<INSTALL_INTERFACE:include>
)

if(WIN32)
    target_link_libraries(idl-comm PRIVATE ws2_32)
endif()

# Install rules
include(GNUInstallDirs)
install(TARGETS idl-comm
    ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR}
)
install(DIRECTORY include/
    DESTINATION ${CMAKE_INSTALL_INCLUDEDIR}
)
